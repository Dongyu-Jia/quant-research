"""Free US CFTC-regulated Kalshi prediction market structural scanner.

100% US-compliant, $0.00 data cost (public Kalshi v2 REST API).
Scans live active non-parlay events (via `/events?with_nested_markets=true`) for:
1. Mutually exclusive combinatorial mispricing (sum of YES asks < 100c or
   sum of YES bids > 100c net of Kalshi's quadratic fee formula).
2. Wide-spread active passive Maker opportunities (spread >= 3c with real 24h volume).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timezone

import httpx
import pandas as pd

from microstructure.config import RAW_DIR

KALSHI_BASE_URL = "https://api.elections.kalshi.com/trade-api/v2"


def kalshi_taker_fee_cents(price_cents: float) -> float:
    """Kalshi standard quadratic taker fee per contract in cents: ceil(0.07 * P * (1-P))."""
    p = max(0.0, min(1.0, price_cents / 100.0))
    return math.ceil(7.0 * p * (1.0 - p) * 100.0) / 100.0


def kalshi_maker_fee_cents(price_cents: float) -> float:
    """Kalshi maker fee (~1/4 of taker on eligible series, 0 on many series)."""
    p = max(0.0, min(1.0, price_cents / 100.0))
    return math.ceil(1.75 * p * (1.0 - p) * 100.0) / 100.0


@dataclass(frozen=True)
class KalshiScanSummary:
    scanned_utc: str
    total_open_markets: int
    total_events: int
    wide_spread_maker_candidates: list[dict]
    combinatorial_candidates: list[dict]


def scan_kalshi_live(max_pages: int = 8, save_snapshot: bool = True) -> KalshiScanSummary:
    """Fetch active open Kalshi events & nested markets via public REST API."""
    rows: list[dict] = []
    event_meta: dict[str, dict] = {}
    cursor: str | None = None

    with httpx.Client(timeout=20.0) as client:
        for _ in range(max_pages):
            params: dict = {
                "status": "open",
                "limit": 100,
                "with_nested_markets": "true",
            }
            if cursor:
                params["cursor"] = cursor
            resp = client.get(f"{KALSHI_BASE_URL}/events", params=params)
            resp.raise_for_status()
            payload = resp.json()
            events = payload.get("events", [])
            if not events:
                break
            for ev in events:
                ev_tkr = ev.get("event_ticker", "")
                mutually_exclusive = bool(ev.get("mutually_exclusive", False))
                event_meta[ev_tkr] = {
                    "title": ev.get("title", ""),
                    "category": ev.get("category", ""),
                    "mutually_exclusive": mutually_exclusive,
                }
                for m in ev.get("markets", []) or []:
                    yes_bid = _parse_cents(m.get("yes_bid"), m.get("yes_bid_dollars"))
                    yes_ask = _parse_cents(m.get("yes_ask"), m.get("yes_ask_dollars"))
                    vol_24h = float(m.get("volume_24h") or m.get("volume_24h_fp") or 0.0)
                    oi = float(m.get("open_interest") or m.get("open_interest_fp") or 0.0)
                    if yes_bid is None or yes_ask is None:
                        continue
                    rows.append(
                        {
                            "ticker": m.get("ticker", ""),
                            "event_ticker": ev_tkr,
                            "category": ev.get("category", ""),
                            "mutually_exclusive": mutually_exclusive,
                            "title": m.get("title", ""),
                            "yes_bid": yes_bid,
                            "yes_ask": yes_ask,
                            "mid": 0.5 * (yes_bid + yes_ask),
                            "spread_cents": yes_ask - yes_bid,
                            "volume_24h": vol_24h,
                            "open_interest": oi,
                            "close_time": m.get("close_time", ""),
                            "taker_fee_cents": kalshi_taker_fee_cents(yes_ask),
                            "maker_fee_cents": kalshi_maker_fee_cents(0.5 * (yes_bid + yes_ask)),
                        }
                    )
            cursor = payload.get("cursor")
            if not cursor:
                break

    df = pd.DataFrame(rows)
    if save_snapshot and not df.empty:
        out = RAW_DIR / "bundle_v1" / "kalshi_live_snapshot.parquet"
        out.parent.mkdir(parents=True, exist_ok=True)
        df.to_parquet(out, index=False)

    maker_cands: list[dict] = []
    comb_cands: list[dict] = []
    if not df.empty:
        # 1. Active wide-spread passive Maker candidates (liquid, mid not pinned to 0/100)
        mk = df[
            (df["yes_bid"] >= 5)
            & (df["yes_ask"] <= 95)
            & (df["spread_cents"] >= 3.0)
            & (df["spread_cents"] <= 25.0)
            & (df["volume_24h"] >= 200.0)
        ].copy()
        mk["net_maker_spread_cents"] = mk["spread_cents"] - 2.0 * mk["maker_fee_cents"]
        mk = mk[mk["net_maker_spread_cents"] >= 1.5].sort_values(
            ["volume_24h", "net_maker_spread_cents"], ascending=[False, False]
        )
        maker_cands = mk.head(15).to_dict(orient="records")

        # 2. Strictly mutually_exclusive multi-leg combinatorial arbitrage scan
        me_df = df[df["mutually_exclusive"]]
        for ev_tkr, grp in me_df.groupby("event_ticker"):
            if len(grp) < 3 or len(grp) > 30:
                continue
            if grp["volume_24h"].sum() < 500.0:
                continue
            # Require active two-sided quotes across all legs
            if (grp["yes_ask"] <= 0).any():
                continue
            sum_ask = float(grp["yes_ask"].sum())
            sum_bid = float(grp["yes_bid"].sum())
            total_fees = float(grp["taker_fee_cents"].sum())
            long_edge = 100.0 - sum_ask - total_fees
            short_edge = sum_bid - 100.0 - total_fees
            if long_edge > 0.0 or short_edge > 0.0 or sum_ask < 101.0 or sum_bid > 101.0:
                comb_cands.append(
                    {
                        "event_ticker": ev_tkr,
                        "category": event_meta.get(ev_tkr, {}).get("category", ""),
                        "title": event_meta.get(ev_tkr, {}).get("title", ""),
                        "n_legs": int(len(grp)),
                        "sum_yes_ask_cents": round(sum_ask, 2),
                        "sum_yes_bid_cents": round(sum_bid, 2),
                        "est_taker_fees_cents": round(total_fees, 2),
                        "net_long_basket_edge_cents": round(long_edge, 2),
                        "net_short_basket_edge_cents": round(short_edge, 2),
                        "event_vol_24h": round(float(grp["volume_24h"].sum()), 1),
                    }
                )
        comb_cands.sort(
            key=lambda x: max(x["net_long_basket_edge_cents"], x["net_short_basket_edge_cents"]),
            reverse=True,
        )

    return KalshiScanSummary(
        scanned_utc=datetime.now(timezone.utc).isoformat(),
        total_open_markets=len(df),
        total_events=int(df["event_ticker"].nunique()) if not df.empty else 0,
        wide_spread_maker_candidates=maker_cands,
        combinatorial_candidates=comb_cands[:15],
    )


def _parse_cents(int_cents, dollar_str) -> float | None:
    if int_cents is not None:
        return float(int_cents)
    if dollar_str is not None:
        try:
            return round(float(dollar_str) * 100.0, 4)
        except (TypeError, ValueError):
            return None
    return None


if __name__ == "__main__":
    res = scan_kalshi_live()
    print(
        f"Kalshi Live Event Scan: {res.total_open_markets} open markets across {res.total_events} events | "
        f"{len(res.wide_spread_maker_candidates)} active maker candidates | "
        f"{len(res.combinatorial_candidates)} mutually-exclusive basket flags"
    )
    for row in res.wide_spread_maker_candidates[:8]:
        print(
            f"  MAKER [{row['category']}]: {row['ticker']} | "
            f"bid={row['yes_bid']:.0f}c ask={row['yes_ask']:.0f}c (net={row['net_maker_spread_cents']:.1f}c) "
            f"vol24h={row['volume_24h']:,.0f}"
        )
    for row in res.combinatorial_candidates[:5]:
        print(
            f"  COMBO [{row['category']}]: {row['event_ticker']} ({row['n_legs']} legs) | "
            f"sumAsk={row['sum_yes_ask_cents']}c sumBid={row['sum_yes_bid_cents']}c "
            f"vol24h={row['event_vol_24h']:,.0f}"
        )
