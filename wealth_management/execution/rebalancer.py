"""Sell-First Rebalance Order Basket Generator with institutional pre-trade risk guards."""

from __future__ import annotations

import math
from typing import Any

from wealth_management.data.fundamentals import fetch_snapshots_batch
from wealth_management.execution.broker import AccountSnapshot


def build_rebalance_plan(
    account: AccountSnapshot,
    target_weights: dict[str, float],
    order_type: str = "LIMIT",       # LIMIT | MIDPRICE | MARKET | MOC
    limit_slippage_bps: float = 15.0,
    min_weight_diff: float = 0.02,   # Ignore drifts < 2% to save commissions
    min_trade_usd: float = 200.0,
    cash_buffer_pct: float = 0.01,   # Keep 1% cash cushion against price ticks
    allow_fractional: bool = False,
    max_single_order_pct: float = 0.40,
    liquidate_unlisted: bool = False,
) -> dict[str, Any]:
    """
    Compare current broker positions against solver target weights and produce
    a strictly Sell-First execution basket with pre-trade risk checks.
    """
    net_liq = float(account.net_liquidation)
    if net_liq <= 0:
        raise ValueError("账户净值必须大于 0 才可生成调仓单。")

    investable_equity = net_liq * (1.0 - max(0.0, min(cash_buffer_pct, 0.20)))
    pos_map = {p.ticker.upper(): p for p in account.positions}
    clean_targets = {k.strip().upper(): float(v) for k, v in target_weights.items() if k.strip().upper() != "CASH"}

    all_tickers = sorted(set(clean_targets.keys()) | (set(pos_map.keys()) if liquidate_unlisted else set()))
    snaps = fetch_snapshots_batch(all_tickers)

    orders: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    warnings: list[str] = []

    slip = float(limit_slippage_bps) / 10000.0

    for sym in all_tickers:
        cur_p = pos_map.get(sym)
        cur_qty = cur_p.qty if cur_p else 0.0
        cur_mv = cur_p.market_value if cur_p else 0.0
        cur_w = cur_mv / net_liq if net_liq > 0 else 0.0
        ref_price = float(
            (cur_p.market_price if (cur_p and cur_p.market_price > 0) else None)
            or snaps.get(sym, {}).get("price")
            or 0.0
        )

        tgt_w = clean_targets.get(sym, 0.0)
        tgt_mv = tgt_w * investable_equity
        diff_w = tgt_w - cur_w
        diff_usd = tgt_mv - cur_mv

        if ref_price <= 0:
            skipped.append({"ticker": sym, "reason": "缺少有效行情价格", "current_weight": round(cur_w, 4), "target_weight": round(tgt_w, 4)})
            continue

        if abs(diff_w) < min_weight_diff and not (tgt_w == 0 and cur_qty > 0 and liquidate_unlisted):
            skipped.append(
                {
                    "ticker": sym,
                    "reason": f"偏离 {diff_w*100:+.2f}% 小于阈值 ±{min_weight_diff*100:.1f}%",
                    "current_weight": round(cur_w, 4),
                    "target_weight": round(tgt_w, 4),
                }
            )
            continue

        if abs(diff_usd) < min_trade_usd:
            skipped.append(
                {
                    "ticker": sym,
                    "reason": f"调整金额 ${abs(diff_usd):.0f} 低于最小单笔门槛 ${min_trade_usd:.0f}",
                    "current_weight": round(cur_w, 4),
                    "target_weight": round(tgt_w, 4),
                }
            )
            continue

        side = "BUY" if diff_usd > 0 else "SELL"
        if side == "SELL" and tgt_w <= 1e-6 and cur_qty > 0:
            # Full liquidation when target weight is zero: avoid leaving 1-share rounding dust
            qty = round(cur_qty, 4) if allow_fractional else float(cur_qty)
        else:
            raw_qty = abs(diff_usd) / ref_price
            if side == "SELL" and cur_qty > 0 and tgt_w >= 0:
                raw_qty = min(raw_qty, cur_qty)
            qty = round(raw_qty, 4) if allow_fractional else float(math.floor(raw_qty))
        if qty <= 0:
            skipped.append(
                {
                    "ticker": sym,
                    "reason": f"按现价 ${ref_price:.2f} 折算不足 1 股（可开启碎股或调高资金）",
                    "current_weight": round(cur_w, 4),
                    "target_weight": round(tgt_w, 4),
                }
            )
            continue

        est_notional = qty * ref_price
        if est_notional / net_liq > max_single_order_pct:
            warnings.append(
                f"{sym} 单笔订单占比 {est_notional/net_liq*100:.1f}% 超过单笔风控线 {max_single_order_pct*100:.0f}%"
            )

        lmt_price = round(ref_price * (1.0 + slip if side == "BUY" else 1.0 - slip), 2)
        est_comm = round(max(0.35, min(qty * 0.0035, est_notional * 0.005)), 2)

        orders.append(
            {
                "ticker": sym,
                "side": side,
                "qty": qty,
                "order_type": order_type.upper(),
                "ref_price": round(ref_price, 2),
                "limit_price": lmt_price,
                "est_notional": round(est_notional, 2),
                "est_commission": est_comm,
                "current_qty": round(cur_qty, 4),
                "current_weight": round(cur_w, 4),
                "target_weight": round(tgt_w, 4),
                "weight_diff": round(diff_w, 4),
            }
        )

    # CRITICAL EXECUTION ORDER: SELL first to free settled cash, then BUY
    orders.sort(key=lambda x: (0 if x["side"] == "SELL" else 1, -x["est_notional"]))

    total_sell = sum(o["est_notional"] for o in orders if o["side"] == "SELL")
    total_buy = sum(o["est_notional"] for o in orders if o["side"] == "BUY")
    total_comm = sum(o["est_commission"] for o in orders)
    projected_cash = account.cash + total_sell - total_buy - total_comm

    if projected_cash < -1.0:
        warnings.append(
            f"预计买入额超出「现有现金 + 预计卖出回收资金」，将产生约 ${abs(projected_cash):,.0f} 融资/保证金占用。"
        )

    return {
        "account": account.to_dict(),
        "orders": orders,
        "skipped": skipped,
        "summary": {
            "order_count": len(orders),
            "sell_count": sum(1 for o in orders if o["side"] == "SELL"),
            "buy_count": sum(1 for o in orders if o["side"] == "BUY"),
            "total_sell_usd": round(total_sell, 2),
            "total_buy_usd": round(total_buy, 2),
            "turnover_pct": round((total_sell + total_buy) / (2.0 * net_liq), 4),
            "est_total_commission": round(total_comm, 2),
            "projected_cash_after": round(projected_cash, 2),
        },
        "pre_trade_checks": {
            "sell_first_ordered": True,
            "cash_sufficient_no_margin": projected_cash >= -1.0,
            "warnings": warnings,
            "all_clear": len(warnings) == 0,
        },
    }
