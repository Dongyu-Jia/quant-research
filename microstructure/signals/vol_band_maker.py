"""Strategy 6: Long-Only Quality Cash-Flow Stock Passive Maker Volatility-Band Engine.

Implements a clean long-only passive maker design:
1. Universe: High-FCF, cash-flow-resilient quality blue chips & index ETFs
   (AAPL, MSFT, GOOGL, AMZN, META, COST, NVDA, AVGO, ADBE, QCOM, QQQ, SPY).
2. Zero short selling (Long-Only -> $0 short borrow fees, zero short-squeeze risk).
3. Strictly point-in-time next-day Volatility Envelope Forecast `sigma_hat_t`:
   HAR-RV (Heterogeneous Autoregressive Realized Volatility: blend of lagged
   1-day, 5-day, and 20-day realized intraday + close-to-close volatility).
4. True 1-minute bar Maker limit-order execution simulation:
   - Passive Limit Buy at `LowerBand = Anchor * (1 - k_buy * sigma_hat_t)`
     -> Strict trade-through fill rule: ONLY fills when `bar.low < LowerBand`
     (zero optimistic queue-position fantasy!).
   - Passive Limit Sell at `UpperBand = Anchor * (1 + k_sell * sigma_hat_t)`
     (or dynamic VWAP / target profit) -> ONLY fills on strictly LATER bars
     `t_bar > t_fill` when `bar.high > UpperBand`.
   - Zero spread paid on passive Maker fills (only IBKR Pro commission `0.5 bps`);
     real observed `bbo-1m` half-spread paid on any forced EOD / timeout exit!
   - Optional SEC EDGAR 8-K blackout filter (avoid catching falling knives on earnings).
   - Supports BOTH Pure Intraday (`max_hold_days=0`, flat at 15:58) AND
     Intraday-Preferred / Short-Swing Carry (`max_hold_days=1, 3, 5`).
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import duckdb
import numpy as np
import pandas as pd

from microstructure.config import PROCESSED_DIR, RAW_DIR
from microstructure.data.corporate_actions import unadjust_yahoo_dividends

BUNDLE_DIR = RAW_DIR / "bundle_v1"

QUALITY_FCF_STOCKS: tuple[str, ...] = (
    "MSFT", "AAPL", "GOOGL", "AMZN", "META", "COST", "AVGO", "ADBE", "QCOM", "NVDA"
)
QUALITY_CORE_NO_AI_HYPER: tuple[str, ...] = (
    "MSFT", "AAPL", "GOOGL", "AMZN", "META", "COST", "ADBE", "QCOM"
)
QUALITY_INDEX_ETFS: tuple[str, ...] = ("QQQ", "SPY")


@dataclass(frozen=True)
class MakerBandConfig:
    name: str
    symbols: tuple[str, ...]
    anchor: Literal["prev_close", "open_0930", "vwap"] = "open_0930"
    k_buy: float = 1.0          # Buy limit at Anchor * (1 - k_buy * sigma_hat)
    k_sell: float = 0.5         # Sell limit at Anchor * (1 + k_sell * sigma_hat), or entry + ...
    sell_mode: Literal["anchor_upper", "entry_plus_sigma", "vwap_reversion"] = "anchor_upper"
    max_hold_days: int = 0      # 0 = pure intraday (flatten at 15:58); >0 = allow overnight carry
    stop_loss_sigma: float | None = None  # optional hard stop in units of sigma_hat below entry
    entry_start_hhmm: int = 935
    entry_end_hhmm: int = 1515
    use_sec_filter: bool = True
    maker_comm_bps: float = 0.5  # IBKR Pro tiered Maker commission per side
    taker_exit_comm_bps: float = 0.8
    max_pos_weight: float = 0.20  # max 20% portfolio per stock


def _load_minute_bars_and_panel(symbols: tuple[str, ...]) -> tuple[pd.DataFrame, pd.DataFrame, dict]:
    """Load RTH 1-min bars for selected quality symbols + daily forecasts."""
    ohlcv_path = BUNDLE_DIR / "equs_mini_ohlcv_1m_2024_2026.parquet"
    panel = pd.read_parquet(PROCESSED_DIR / "daily_panel.parquet")
    ca_path = BUNDLE_DIR / "corporate_actions_2024_2026.parquet"

    ca_lookup: dict[tuple[str, str], tuple[float, float]] = {}
    if ca_path.exists():
        ca = unadjust_yahoo_dividends(pd.read_parquet(ca_path))
        for (sym, ex_d), grp in ca.groupby(["symbol", "ex_date"]):
            ca_lookup[(str(sym), str(ex_d))] = (
                float(grp["split_ratio"].prod()),
                float(grp["raw_cash_dividend"].sum()),
            )

    # Filter daily panel to target symbols & compute strictly point-in-time HAR-RV forecast
    p = panel[panel["symbol"].isin(symbols)].sort_values(["symbol", "trade_date"]).copy()
    out_p = []
    for sym, g in p.groupby("symbol", sort=False):
        g = g.sort_values("trade_date").copy()
        # Daily realized volatility proxy: combine intraday RV (from 1m bars) & |ret_cc|
        day_rv = g["intraday_rv_1550"].fillna(g["ret_cc"].abs()).clip(lower=0.004, upper=0.15)
        rv1 = day_rv.shift(1)
        rv5 = day_rv.rolling(5, min_periods=3).mean().shift(1)
        rv20 = day_rv.rolling(20, min_periods=10).mean().shift(1)
        cc20 = g["ret_cc"].rolling(20, min_periods=10).std(ddof=1).shift(1)
        # HAR-RV next-day volatility forecast (strictly t-1 lagged, ZERO look-ahead!)
        g["sigma_hat"] = (0.30 * rv1 + 0.35 * rv5 + 0.20 * rv20 + 0.15 * cc20).clip(lower=0.005, upper=0.10)
        g["prev_close_raw"] = g["px_1559_close"].shift(1)
        # Adjust prev_close into today's price scale if today is an ex-split day!
        adj_prev = []
        for d, pc in zip(g["trade_date"], g["prev_close_raw"]):
            sp, dv = ca_lookup.get((sym, d), (1.0, 0.0))
            if np.isfinite(pc) and sp > 0:
                adj_prev.append((pc / sp) - dv)
            else:
                adj_prev.append(np.nan)
        g["prev_close_today_scale"] = adj_prev
        out_p.append(g)
    p = pd.concat(out_p, ignore_index=True)

    sym_sql = ",".join(f"'{s}'" for s in symbols)
    con = duckdb.connect()
    bars = con.execute(f"""
        WITH raw AS (
            SELECT
                symbol,
                strftime(timezone('America/New_York', ts_event), '%Y-%m-%d') AS trade_date,
                extract('hour' FROM timezone('America/New_York', ts_event))*100
                    + extract('minute' FROM timezone('America/New_York', ts_event)) AS hhmm,
                open, high, low, close, CAST(volume AS DOUBLE) AS volume
            FROM read_parquet('{ohlcv_path}')
            WHERE symbol IN ({sym_sql}) AND close > 0 AND open > 0
        )
        SELECT * FROM raw
        WHERE hhmm >= 930 AND hhmm <= 1559
        ORDER BY symbol, trade_date, hhmm
    """).df()
    con.close()
    return bars, p, ca_lookup


def run_maker_vol_band_backtest(
    cfg: MakerBandConfig,
    bars: pd.DataFrame,
    panel: pd.DataFrame,
    ca_lookup: dict[tuple[str, str], tuple[float, float]],
    all_dates: pd.Index,
    qqq_daily: pd.Series,
) -> dict:
    """Run exact 1-minute passive Maker limit-order simulation across all symbols."""
    p_sub = panel[panel["symbol"].isin(cfg.symbols)].copy()
    date_list = sorted(all_dates)
    date_to_idx = {d: i for i, d in enumerate(date_list)}

    # Group bars by (symbol, trade_date) for ultra-fast numpy inner loop
    bar_dict: dict[tuple[str, str], tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = {}
    for (sym, d), g in bars[bars["symbol"].isin(cfg.symbols)].groupby(["symbol", "trade_date"], sort=False):
        bar_dict[(str(sym), str(d))] = (
            g["hhmm"].to_numpy(dtype=np.int32),
            g["open"].to_numpy(dtype=np.float64),
            g["high"].to_numpy(dtype=np.float64),
            g["low"].to_numpy(dtype=np.float64),
            g["close"].to_numpy(dtype=np.float64),
            g["volume"].to_numpy(dtype=np.float64),
        )

    # Track daily portfolio mark-to-market & closed trade log
    # Each stock receives fixed capital slot `slot_w = min(1/N, max_pos_weight)`
    slot_w = min(1.0 / max(len(cfg.symbols), 1), cfg.max_pos_weight)
    daily_gross = np.zeros(len(date_list), dtype=np.float64)
    daily_cost = np.zeros(len(date_list), dtype=np.float64)
    daily_invested = np.zeros(len(date_list), dtype=np.float64)
    trade_log: list[dict] = []

    for sym, sym_p in p_sub.groupby("symbol", sort=False):
        sym_p = sym_p.sort_values("trade_date").reset_index(drop=True)
        in_pos = False
        entry_px = 0.0
        entry_date = ""
        entry_sigma = 0.0
        sell_limit_px = 0.0
        stop_px = 0.0
        hold_days = 0
        prev_mtm_px = 0.0

        for _, row in sym_p.iterrows():
            d = str(row["trade_date"])
            if d not in date_to_idx:
                continue
            di = date_to_idx[d]
            key = (str(sym), d)
            if key not in bar_dict:
                continue

            hhmm, op, hi, lo, cl, vol = bar_dict[key]
            if len(hhmm) < 60 or hhmm[-1] < 1555:
                continue  # skip early-close half days

            sigma_hat = float(row["sigma_hat"]) if pd.notna(row["sigma_hat"]) else np.nan
            if not np.isfinite(sigma_hat):
                continue
            hs_eod = float(row["hs_1558_bps"]) if pd.notna(row.get("hs_1558_bps")) else 2.0
            hs_eod = min(max(hs_eod, 0.5), 25.0)
            sec_blackout = bool(row.get("sec_blackout_0930", False)) or bool(row.get("sec_blackout_1550", False))

            # If carrying position overnight into day `d`, apply today's ex-split & ex-div cleanly!
            if in_pos:
                sp, dv = ca_lookup.get((str(sym), d), (1.0, 0.0))
                if sp != 1.0 or dv != 0.0:
                    # Cash dividend accrues on ex-date; prices scale by 1/sp
                    div_ret = (sp * dv) / prev_mtm_px
                    daily_gross[di] += slot_w * div_ret
                    entry_px = entry_px / sp
                    prev_mtm_px = prev_mtm_px / sp
                    sell_limit_px = sell_limit_px / sp
                    stop_px = stop_px / sp

                hold_days += 1
                daily_invested[di] += slot_w

                # Check intraday limit-sell or stop-loss on day `d`
                exited = False
                exit_px = 0.0
                exit_type = ""
                for j in range(len(hhmm)):
                    if hhmm[j] > 1558:
                        break
                    # Check stop first (conservative ordering if both hit in same bar)
                    if stop_px > 0.0 and lo[j] <= stop_px:
                        exit_px = min(op[j], stop_px)
                        exit_type = "stop_taker"
                        exited = True
                        break
                    # Strict Maker trade-through: high MUST strictly exceed sell_limit_px
                    if hi[j] > sell_limit_px:
                        exit_px = max(op[j], sell_limit_px) if j == 0 else sell_limit_px
                        exit_type = "limit_maker"
                        exited = True
                        break

                if not exited and hold_days >= cfg.max_hold_days:
                    # Flatten at 15:58 close (pay real observed RTH half-spread + taker comm)
                    idx_1558 = int(np.searchsorted(hhmm, 1558, side="right")) - 1
                    idx_1558 = max(0, min(idx_1558, len(hhmm) - 1))
                    exit_px = cl[idx_1558]
                    exit_type = "timeout_eod"
                    exited = True

                if exited:
                    day_ret = (exit_px / prev_mtm_px) - 1.0
                    exit_cost_bps = (
                        cfg.maker_comm_bps
                        if exit_type == "limit_maker"
                        else (hs_eod + cfg.taker_exit_comm_bps)
                    )
                    daily_gross[di] += slot_w * day_ret
                    daily_cost[di] += slot_w * (exit_cost_bps / 10_000.0)
                    tot_trade_ret = (exit_px / entry_px) - 1.0
                    tot_cost_bps = cfg.maker_comm_bps + exit_cost_bps
                    trade_log.append(
                        {
                            "symbol": sym,
                            "entry_date": entry_date,
                            "exit_date": d,
                            "hold_days": hold_days,
                            "exit_type": exit_type,
                            "gross_bps": tot_trade_ret * 10_000.0,
                            "cost_bps": tot_cost_bps,
                            "net_bps": tot_trade_ret * 10_000.0 - tot_cost_bps,
                        }
                    )
                    in_pos = False
                else:
                    # Still holding overnight: mark-to-market at today's 15:58 close
                    idx_1558 = int(np.searchsorted(hhmm, 1558, side="right")) - 1
                    c_end = cl[max(0, min(idx_1558, len(hhmm) - 1))]
                    daily_gross[di] += slot_w * ((c_end / prev_mtm_px) - 1.0)
                    prev_mtm_px = c_end
                continue  # 1 trade per stock per day max

            # --- Not currently in a position: evaluate new passive Maker Limit Buy ---
            if cfg.use_sec_filter and sec_blackout:
                continue

            # Determine anchor price strictly point-in-time
            if cfg.anchor == "prev_close":
                anchor_px = float(row["prev_close_today_scale"])
                if not np.isfinite(anchor_px) or anchor_px <= 0:
                    continue
                buy_limit_arr = np.full(len(hhmm), anchor_px * (1.0 - cfg.k_buy * sigma_hat))
                anchor_arr = np.full(len(hhmm), anchor_px)
            elif cfg.anchor == "open_0930":
                anchor_px = float(op[0])
                buy_limit_arr = np.full(len(hhmm), anchor_px * (1.0 - cfg.k_buy * sigma_hat))
                anchor_arr = np.full(len(hhmm), anchor_px)
            elif cfg.anchor == "vwap":
                # Running strictly causal VWAP up to bar j-1 (zero look-ahead!)
                cum_pv = np.cumsum(cl * vol)
                cum_v = np.cumsum(vol)
                vwap_now = np.divide(cum_pv, cum_v, out=cl.copy(), where=cum_v > 0)
                vwap_lag = np.concatenate([[op[0]], vwap_now[:-1]])
                anchor_arr = vwap_lag
                buy_limit_arr = vwap_lag * (1.0 - cfg.k_buy * sigma_hat)
            else:
                raise ValueError(cfg.anchor)

            # Scan intraday minute bars for passive Limit Buy fill (strict trade-through: low < limit)
            fill_idx = -1
            for j in range(len(hhmm)):
                if hhmm[j] < cfg.entry_start_hhmm:
                    continue
                if hhmm[j] > cfg.entry_end_hhmm:
                    break
                # Strict trade-through: price must dip strictly BELOW our passive bid
                # (Also if open already gapped below limit at entry_start, we fill at open or wait)
                if lo[j] < buy_limit_arr[j]:
                    entry_px = min(op[j], buy_limit_arr[j])
                    fill_idx = j
                    break

            if fill_idx < 0:
                continue

            # Filled via passive Maker Limit Buy! Pay ONLY Maker commission (0 spread!)
            daily_invested[di] += slot_w
            daily_cost[di] += slot_w * (cfg.maker_comm_bps / 10_000.0)
            entry_date = d
            entry_sigma = sigma_hat
            hold_days = 0

            # Set passive Limit Sell target
            if cfg.sell_mode == "anchor_upper":
                sell_limit_px = anchor_arr[fill_idx] * (1.0 + cfg.k_sell * sigma_hat)
            elif cfg.sell_mode == "entry_plus_sigma":
                sell_limit_px = entry_px * (1.0 + cfg.k_sell * sigma_hat)
            elif cfg.sell_mode == "vwap_reversion":
                sell_limit_px = anchor_arr[fill_idx]  # revert to anchor/VWAP
            else:
                raise ValueError(cfg.sell_mode)

            stop_px = (
                entry_px * (1.0 - cfg.stop_loss_sigma * sigma_hat)
                if cfg.stop_loss_sigma is not None
                else 0.0
            )

            # Scan STRICTLY LATER bars (`j > fill_idx`) on same day for Maker Limit Sell fill
            exited = False
            exit_px = 0.0
            exit_type = ""
            for j in range(fill_idx + 1, len(hhmm)):
                if hhmm[j] > 1558:
                    break
                if stop_px > 0.0 and lo[j] <= stop_px:
                    exit_px = min(op[j], stop_px)
                    exit_type = "stop_taker"
                    exited = True
                    break
                if hi[j] > sell_limit_px:
                    exit_px = sell_limit_px
                    exit_type = "limit_maker"
                    exited = True
                    break

            if not exited and cfg.max_hold_days == 0:
                # Pure intraday: flatten at 15:58 close (pay real half-spread + taker comm)
                idx_1558 = int(np.searchsorted(hhmm, 1558, side="right")) - 1
                exit_px = cl[max(fill_idx + 1, min(idx_1558, len(hhmm) - 1))]
                exit_type = "eod_flatten"
                exited = True

            if exited:
                ret = (exit_px / entry_px) - 1.0
                exit_cost_bps = (
                    cfg.maker_comm_bps
                    if exit_type == "limit_maker"
                    else (hs_eod + cfg.taker_exit_comm_bps)
                )
                daily_gross[di] += slot_w * ret
                daily_cost[di] += slot_w * (exit_cost_bps / 10_000.0)
                trade_log.append(
                    {
                        "symbol": sym,
                        "entry_date": d,
                        "exit_date": d,
                        "hold_days": 0,
                        "exit_type": exit_type,
                        "gross_bps": ret * 10_000.0,
                        "cost_bps": cfg.maker_comm_bps + exit_cost_bps,
                        "net_bps": ret * 10_000.0 - (cfg.maker_comm_bps + exit_cost_bps),
                    }
                )
                in_pos = False
            else:
                # Carry overnight! Mark-to-market to 15:58 close today
                idx_1558 = int(np.searchsorted(hhmm, 1558, side="right")) - 1
                c_end = cl[max(fill_idx + 1, min(idx_1558, len(hhmm) - 1))]
                daily_gross[di] += slot_w * ((c_end / entry_px) - 1.0)
                prev_mtm_px = c_end
                in_pos = True

    idx = pd.Index(date_list)
    daily_net = pd.Series(daily_gross - daily_cost, index=idx)
    daily_gr = pd.Series(daily_gross, index=idx)
    daily_inv = pd.Series(daily_invested, index=idx)
    # Also compute realistic total return when idle cash earns 4.3% T-bill (SGOV)
    tbill_daily = 0.043 / 252.0
    idle_frac = (1.0 - daily_inv).clip(lower=0.0)
    daily_total_with_tbill = daily_net + idle_frac * tbill_daily

    tdf = pd.DataFrame(trade_log)
    return {
        "name": cfg.name,
        "all": _calc_stats(daily_net, daily_gr, daily_inv, daily_total_with_tbill, qqq_daily, tdf),
        "is_24_25": _calc_stats(
            daily_net[idx < "2026-01-01"],
            daily_gr[idx < "2026-01-01"],
            daily_inv[idx < "2026-01-01"],
            daily_total_with_tbill[idx < "2026-01-01"],
            qqq_daily[idx < "2026-01-01"],
            tdf[tdf["exit_date"] < "2026-01-01"] if not tdf.empty else tdf,
        ),
        "oos_2026": _calc_stats(
            daily_net[idx >= "2026-01-01"],
            daily_gr[idx >= "2026-01-01"],
            daily_inv[idx >= "2026-01-01"],
            daily_total_with_tbill[idx >= "2026-01-01"],
            qqq_daily[idx >= "2026-01-01"],
            tdf[tdf["exit_date"] >= "2026-01-01"] if not tdf.empty else tdf,
        ),
    }


def _calc_stats(
    net_r: pd.Series,
    gross_r: pd.Series,
    inv: pd.Series,
    tot_tbill_r: pd.Series,
    qqq: pd.Series,
    tdf: pd.DataFrame,
) -> dict:
    n = len(net_r)
    if n < 10:
        return {}
    yrs = n / 252.0
    eq = (1.0 + net_r).cumprod()
    eq_tb = (1.0 + tot_tbill_r).cumprod()
    net_cagr = float(eq.iloc[-1] ** (1.0 / yrs) - 1.0)
    tot_cagr = float(eq_tb.iloc[-1] ** (1.0 / yrs) - 1.0)
    std = float(net_r.std(ddof=1))
    g_std = float(gross_r.std(ddof=1))
    vol = std * np.sqrt(252.0)
    net_sharpe = float((net_r.mean() / std) * np.sqrt(252.0)) if std > 1e-12 else 0.0
    gross_sharpe = float((gross_r.mean() / g_std) * np.sqrt(252.0)) if g_std > 1e-12 else 0.0
    # Excess Sharpe over 4.3% T-bill for the total-with-tbill curve
    ex_tb = tot_tbill_r - (0.043 / 252.0)
    tot_ex_sharpe = float((ex_tb.mean() / ex_tb.std(ddof=1)) * np.sqrt(252.0)) if ex_tb.std(ddof=1) > 1e-12 else 0.0
    mdd = float((eq / eq.cummax() - 1.0).min())
    mdd_tb = float((eq_tb / eq_tb.cummax() - 1.0).min())

    al = pd.concat([net_r.rename("y"), qqq.rename("x")], axis=1).dropna()
    beta = float(np.cov(al["y"], al["x"], ddof=1)[0, 1] / np.var(al["x"], ddof=1)) if len(al) > 10 else 0.0

    n_trades = len(tdf)
    maker_exit_pct = float((tdf["exit_type"] == "limit_maker").mean()) if n_trades > 0 else 0.0
    win_rate = float((tdf["net_bps"] > 0).mean()) if n_trades > 0 else 0.0
    avg_net_bps = float(tdf["net_bps"].mean()) if n_trades > 0 else 0.0
    avg_cost_bps = float(tdf["cost_bps"].mean()) if n_trades > 0 else 0.0
    return {
        "n_trades": n_trades,
        "avg_invested_pct": round(float(inv.mean()) * 100.0, 1),
        "maker_exit_pct": round(maker_exit_pct * 100.0, 1),
        "win_rate_pct": round(win_rate * 100.0, 1),
        "avg_net_bps": round(avg_net_bps, 1),
        "avg_cost_bps": round(avg_cost_bps, 1),
        "gross_sharpe": round(gross_sharpe, 2),
        "net_sharpe": round(net_sharpe, 2),
        "tot_ex_sharpe": round(tot_ex_sharpe, 2),
        "net_cagr_pct": round(net_cagr * 100.0, 2),
        "tot_cagr_with_tbill_pct": round(tot_cagr * 100.0, 2),
        "vol_pct": round(vol * 100.0, 2),
        "max_dd_pct": round(mdd * 100.0, 2),
        "max_dd_with_tbill_pct": round(mdd_tb * 100.0, 2),
        "beta_qqq": round(beta, 3),
    }


def run_suite() -> list[dict]:
    all_syms = tuple(sorted(set(QUALITY_FCF_STOCKS) | set(QUALITY_INDEX_ETFS)))
    bars, panel, ca_lookup = _load_minute_bars_and_panel(all_syms)
    all_dates = pd.Index(sorted(panel["trade_date"].unique()))
    qqq_daily = panel[panel["symbol"] == "QQQ"].set_index("trade_date")["ret_cc"].reindex(all_dates).fillna(0.0)

    configs = [
        # --- A. Pure Intraday (max_hold_days=0, flat at 15:58, ZERO overnight risk) ---
        MakerBandConfig("V1_PureIntraday_OpenAnchor_-1.0s_to_+0.5s (10 FCF)", QUALITY_FCF_STOCKS, "open_0930", 1.0, 0.5, "anchor_upper", max_hold_days=0),
        MakerBandConfig("V2_PureIntraday_OpenAnchor_-1.2s_to_0.0s (10 FCF)", QUALITY_FCF_STOCKS, "open_0930", 1.2, 0.0, "anchor_upper", max_hold_days=0),
        MakerBandConfig("V3_PureIntraday_VWAP_-1.0s_to_VWAP (10 FCF)", QUALITY_FCF_STOCKS, "vwap", 1.0, 0.0, "vwap_reversion", max_hold_days=0),
        MakerBandConfig("V4_PureIntraday_PrevClose_-1.5s_to_-0.2s (10 FCF)", QUALITY_FCF_STOCKS, "prev_close", 1.5, -0.2, "anchor_upper", max_hold_days=0),
        MakerBandConfig("V5_PureIntraday_OpenAnchor_-1.0s_to_+0.3s (QQQ/SPY)", QUALITY_INDEX_ETFS, "open_0930", 1.0, 0.3, "anchor_upper", max_hold_days=0, max_pos_weight=0.50),
        # --- B. Intraday-Preferred, Overnight Carry Allowed (1d / 3d / 5d) ---
        MakerBandConfig("V6_Carry1d_OpenAnchor_-1.0s_to_+0.5s (10 FCF)", QUALITY_FCF_STOCKS, "open_0930", 1.0, 0.5, "anchor_upper", max_hold_days=1),
        MakerBandConfig("V7_Carry3d_OpenAnchor_-1.2s_to_+0.8s (10 FCF)", QUALITY_FCF_STOCKS, "open_0930", 1.2, 0.8, "anchor_upper", max_hold_days=3),
        MakerBandConfig("V8_Carry5d_PrevClose_-1.5s_to_+1.0s (10 FCF)", QUALITY_FCF_STOCKS, "prev_close", 1.5, 1.0, "anchor_upper", max_hold_days=5),
        MakerBandConfig("V9_Carry5d_PrevClose_-1.5s_to_+1.0s (8 Core FCF)", QUALITY_CORE_NO_AI_HYPER, "prev_close", 1.5, 1.0, "anchor_upper", max_hold_days=5),
        MakerBandConfig("V10_Carry3d_PrevClose_-1.5s_to_+0.5s (QQQ/SPY)", QUALITY_INDEX_ETFS, "prev_close", 1.5, 0.5, "anchor_upper", max_hold_days=3, max_pos_weight=0.50),
        MakerBandConfig("V11_Carry5d_PrevClose_-1.2s_to_+0.8s_Stop3s (10 FCF)", QUALITY_FCF_STOCKS, "prev_close", 1.2, 0.8, "anchor_upper", max_hold_days=5, stop_loss_sigma=3.0),
        MakerBandConfig("V12_Carry3d_PrevClose_-1.5s_to_+1.0s_NO8K (10 FCF)", QUALITY_FCF_STOCKS, "prev_close", 1.5, 1.0, "anchor_upper", max_hold_days=3, use_sec_filter=False),
    ]

    results = []
    header = (
        f"{'Strategy':54s} | {'NetS':>5s} | {'IS_S':>5s} | {'OOS_S':>5s} | "
        f"{'NetCAGR':>7s} | {'+TBill':>7s} | {'MaxDD':>6s} | {'Inv%':>4s} | {'BetaQ':>5s} | "
        f"{'Win%':>4s} | {'MkEx%':>5s} | {'NetBp':>5s} | {'Trades':>5s}"
    )
    print(header)
    print("-" * len(header))
    for cfg in configs:
        res = run_maker_vol_band_backtest(cfg, bars, panel, ca_lookup, all_dates, qqq_daily)
        results.append(res)
        a, i, o = res["all"], res["is_24_25"], res["oos_2026"]
        print(
            f"{cfg.name[:54]:54s} | {a['net_sharpe']:5.2f} | {i['net_sharpe']:5.2f} | {o['net_sharpe']:5.2f} | "
            f"{a['net_cagr_pct']:6.2f}% | {a['tot_cagr_with_tbill_pct']:6.2f}% | {a['max_dd_pct']:5.1f}% | "
            f"{a['avg_invested_pct']:4.1f} | {a['beta_qqq']:5.2f} | {a['win_rate_pct']:4.1f} | "
            f"{a['maker_exit_pct']:5.1f} | {a['avg_net_bps']:5.1f} | {a['n_trades']:5d}"
        )

    # Also print QQQ Buy-and-Hold over exact same dates for honest comparison
    eq_q = (1.0 + qqq_daily).cumprod()
    yrs = len(qqq_daily) / 252.0
    q_cagr = (eq_q.iloc[-1] ** (1.0 / yrs) - 1.0) * 100.0
    q_ex = qqq_daily - 0.043 / 252.0
    q_sh = (qqq_daily.mean() / qqq_daily.std(ddof=1)) * np.sqrt(252.0)
    q_ex_sh = (q_ex.mean() / q_ex.std(ddof=1)) * np.sqrt(252.0)
    q_mdd = (eq_q / eq_q.cummax() - 1.0).min() * 100.0
    print("-" * len(header))
    print(f"Benchmark QQQ Buy&Hold (2024-2026): CAGR={q_cagr:.2f}% | RawSharpe={q_sh:.2f} | ExcessSharpe(vs 4.3%)={q_ex_sh:.2f} | MaxDD={q_mdd:.1f}%")
    return results


if __name__ == "__main__":
    run_suite()
