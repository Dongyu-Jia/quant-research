"""Track 2 Full Research & Walk-Forward Validation Suite.

Evaluates all four US-compliant microstructure strategy families on real
Databento consolidated SIP (`ohlcv-1m`, strict RTH `bbo-1m`) + official Nasdaq
NOII (`XNAS.ITCH` `imbalance`) + Official Nasdaq Opening/Closing Cross prices
(`XNAS.ITCH` `statistics`) + SEC EDGAR exact-second 8-K/10-Q/10-K filter,
with strict In-Sample (2024-2025) vs Out-of-Sample (2026) verification.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

from microstructure.backtest.engine import CostModel, evaluate_trades
from microstructure.config import PROCESSED_DIR
from microstructure.data.feature_store import DAILY_PANEL_PATH, build_daily_panel
from microstructure.signals.cross_sectional_rev import build_cross_sectional_reversion_trades
from microstructure.signals.etf_basis_arb import build_etf_basis_trades
from microstructure.signals.leveraged_etf_flow import (
    build_overnight_flow_reversion_trades,
    build_preclose_flow_drift_trades,
)
from microstructure.signals.moc_imbalance import (
    build_moc_overnight_fade_trades,
    build_moc_preclose_momentum_trades,
)

REPORT_JSON_PATH = PROCESSED_DIR / "track2_research_report.json"
REPORT_MD_PATH = PROCESSED_DIR / "track2_research_report.md"


def run_all_experiments(rebuild_panel: bool = False) -> dict:
    panel = build_daily_panel(force_rebuild=rebuild_panel or (not DAILY_PANEL_PATH.exists()))
    all_dates = pd.Index(sorted(panel["trade_date"].unique()))
    is_dates = pd.Index([d for d in all_dates if d < "2026-01-01"])
    oos_dates = pd.Index([d for d in all_dates if d >= "2026-01-01"])
    imb_is_dates = pd.Index([d for d in all_dates if "2025-01-01" <= d < "2026-01-01"])

    bench = panel[panel["symbol"].isin(["QQQ", "SPY"])].pivot(
        index="trade_date", columns="symbol", values="ret_cc"
    ).reindex(all_dates)

    qqq_stats = _benchmark_summary(bench["QQQ"], "QQQ_BuyHold_Full")
    qqq_oos_stats = _benchmark_summary(bench.loc[oos_dates, "QQQ"], "QQQ_BuyHold_OOS_2026")

    experiments: list[tuple[str, pd.DataFrame, CostModel, pd.Index, pd.Index]] = [
        # --- Family 1: Single-Stock 2x Leveraged ETF Mechanical Closing Flow ---
        (
            "S1A_LevETF_PreClose_1530_OfficialClose (Taker->MOC)",
            build_preclose_flow_drift_trades(
                panel,
                entry_col="px_1530_close",
                exit_col="px_official_close",
                flow_col="lev_flow_ratio_1530",
                entry_hs_col="hs_1530_bps",
                exit_hs_col="hs_1558_bps",
                min_abs_flow=0.005,
                min_abs_intraday_ret=0.02,
                market_neutral=False,
            ),
            CostModel(mode="taker_entry_auction_exit", is_overnight=False),
            is_dates,
            oos_dates,
        ),
        (
            "S1B_LevETF_PreClose_1530_1558 (Continuous Taker)",
            build_preclose_flow_drift_trades(
                panel,
                entry_col="px_1530_close",
                exit_col="px_1558_close",
                flow_col="lev_flow_ratio_1530",
                entry_hs_col="hs_1530_bps",
                exit_hs_col="hs_1558_bps",
                min_abs_flow=0.005,
                min_abs_intraday_ret=0.02,
                market_neutral=False,
            ),
            CostModel(mode="taker", is_overnight=False),
            is_dates,
            oos_dates,
        ),
        (
            "S1C_LevETF_Overnight_Fade_NewsFiltered (MOC->09:45)",
            build_overnight_flow_reversion_trades(
                panel,
                exit_ret_col="ret_1559_to_next_0945",
                flow_col="lev_flow_ratio_1550",
                entry_hs_col="hs_1558_bps",
                exit_hs_col="next_hs_0945_bps",
                min_abs_flow=0.005,
                min_abs_intraday_ret=0.02,
                use_sec_filter=True,
                market_neutral=False,
            ),
            CostModel(mode="auction_entry_taker_exit", is_overnight=True),
            is_dates,
            oos_dates,
        ),
        # --- Family 2: Official Nasdaq NOII MOC Imbalance (`XNAS.ITCH`) ---
        (
            "S2A_Nasdaq_MOC_Mom_1550_OfficialClose (Taker->MOC)",
            build_moc_preclose_momentum_trades(
                panel,
                snap_time="1550",
                exit_target="official_close",
                min_abs_imb_pct_adv=0.01,
                min_abs_imb_skew=0.25,
                use_sec_filter=False,
                market_neutral=False,
            ),
            CostModel(mode="taker_entry_auction_exit", is_overnight=False),
            imb_is_dates,
            oos_dates,
        ),
        (
            "S2B_Nasdaq_MOC_Mom_1550_OfficialClose_MktNeutral (Taker->MOC)",
            build_moc_preclose_momentum_trades(
                panel,
                snap_time="1550",
                exit_target="official_close",
                min_abs_imb_pct_adv=0.008,
                min_abs_imb_skew=0.20,
                use_sec_filter=False,
                market_neutral=True,
            ),
            CostModel(mode="taker_entry_auction_exit", is_overnight=False),
            imb_is_dates,
            oos_dates,
        ),
        (
            "S2C_Nasdaq_MOC_Mom_1555_1559_MktNeutral (Continuous Taker)",
            build_moc_preclose_momentum_trades(
                panel,
                snap_time="1555",
                exit_target="1559",
                min_abs_imb_pct_adv=0.008,
                min_abs_imb_skew=0.20,
                use_sec_filter=False,
                market_neutral=True,
            ),
            CostModel(mode="taker", is_overnight=False),
            imb_is_dates,
            oos_dates,
        ),
        (
            "S2D_Nasdaq_MOC_Mom_1555_OfficialClose_MktNeutral (Taker->Close)",
            build_moc_preclose_momentum_trades(
                panel,
                snap_time="1555",
                exit_target="official_close",
                min_abs_imb_pct_adv=0.008,
                min_abs_imb_skew=0.20,
                use_sec_filter=False,
                market_neutral=True,
            ),
            CostModel(mode="taker_entry_auction_exit", is_overnight=False),
            imb_is_dates,
            oos_dates,
        ),
        (
            "S2E_Nasdaq_MOC_Overnight_Fade_NewsFilt (IO/MOC -> MOO Open)",
            build_moc_overnight_fade_trades(
                panel,
                snap_time="1555",
                exit_ret_col="ret_official_close_to_next_official_open",
                entry_hs_col="hs_1558_bps",
                exit_hs_col="next_hs_0935_bps",
                min_abs_imb_pct_adv=0.01,
                min_abs_imb_skew=0.25,
                use_sec_filter=True,
                market_neutral=True,
            ),
            CostModel(mode="auction_both", is_overnight=True),
            imb_is_dates,
            oos_dates,
        ),
        (
            "S2F_Nasdaq_MOC_Overnight_Fade_NewsFilt (IO/MOC -> 09:45)",
            build_moc_overnight_fade_trades(
                panel,
                snap_time="1555",
                exit_ret_col="ret_official_close_to_next_0945",
                entry_hs_col="hs_1558_bps",
                exit_hs_col="next_hs_0945_bps",
                min_abs_imb_pct_adv=0.01,
                min_abs_imb_skew=0.25,
                use_sec_filter=True,
                market_neutral=True,
            ),
            CostModel(mode="auction_entry_taker_exit", is_overnight=True),
            imb_is_dates,
            oos_dates,
        ),
        # --- Family 3: Cross-Sectional Intraday / Multi-Day Stat Arb ---
        (
            "S3A_Intraday_OpenMomentum_1000_1550 (MktNeutral, Taker)",
            build_cross_sectional_reversion_trades(
                panel,
                signal_ret_col="ret_0930_to_1000",
                target_ret_col="ret_1000_to_1550",
                entry_hs_col="hs_1000_bps",
                exit_hs_col="hs_1550_bps",
                top_k=5,
                min_abs_z=0.75,
                use_sec_filter=False,
                sec_col="sec_blackout_0930",
                momentum=True,
            ),
            CostModel(mode="taker", is_overnight=False),
            is_dates,
            oos_dates,
        ),
        (
            "S3B_3Day_ShortTerm_Momentum (MktNeutral, MOC->MOC)",
            build_cross_sectional_reversion_trades(
                panel,
                signal_ret_col="ret_3d_to_1550",
                target_ret_col="ret_1559_to_next_1559",
                entry_hs_col="hs_1558_bps",
                exit_hs_col="next_hs_1559_bps",
                top_k=5,
                min_abs_z=0.80,
                use_sec_filter=False,
                sec_col="sec_blackout_1550",
                momentum=True,
            ),
            CostModel(mode="auction_both", is_overnight=True),
            is_dates,
            oos_dates,
        ),
        (
            "S3C_1Day_CloseToClose_Residual_Rev (MktNeutral, MOC->MOC)",
            build_cross_sectional_reversion_trades(
                panel,
                signal_ret_col="ret_prev_to_1555",
                target_ret_col="ret_1559_to_next_1559",
                entry_hs_col="hs_1558_bps",
                exit_hs_col="next_hs_1559_bps",
                top_k=5,
                min_abs_z=0.75,
                use_sec_filter=True,
                sec_col="sec_blackout_1550",
                momentum=False,
            ),
            CostModel(mode="auction_both", is_overnight=True),
            is_dates,
            oos_dates,
        ),
        # --- Family 4: Leveraged ETF vs Underlying Intraday NAV Basis Arbitrage ---
        (
            "S4A_ETF_Basis_Arb_PreClose_1530_1558 (DeltaNeutral, Taker)",
            build_etf_basis_trades(
                panel,
                signal_window="prev_to_1530",
                holding_window="1530_to_1558",
                min_abs_basis_bps=25.0,
            ),
            CostModel(mode="taker", is_overnight=False),
            is_dates,
            oos_dates,
        ),
        (
            "S4B_ETF_Basis_Arb_PreClose_1530_1559 (DeltaNeutral, Taker)",
            build_etf_basis_trades(
                panel,
                signal_window="prev_to_1530",
                holding_window="1530_to_1559",
                min_abs_basis_bps=25.0,
            ),
            CostModel(mode="taker", is_overnight=False),
            is_dates,
            oos_dates,
        ),
        (
            "S4C_ETF_Basis_Arb_PreClose_HighThresh_50bp (DeltaNeutral, Taker)",
            build_etf_basis_trades(
                panel,
                signal_window="prev_to_1530",
                holding_window="1530_to_1559",
                min_abs_basis_bps=50.0,
            ),
            CostModel(mode="taker", is_overnight=False),
            is_dates,
            oos_dates,
        ),
    ]

    results: list[dict] = []
    daily_curves: dict[str, pd.DataFrame] = {}

    for name, trades_df, cm, s_is_dates, s_oos_dates in experiments:
        full_dates = s_is_dates.union(s_oos_dates)
        m_all, d_all = evaluate_trades(trades_df, full_dates, bench, cm, name=name, period_label="ALL")
        m_is, _ = evaluate_trades(trades_df, s_is_dates, bench, cm, name=name, period_label="IS")
        m_oos, _ = evaluate_trades(trades_df, s_oos_dates, bench, cm, name=name, period_label="OOS_2026")

        cm_stress = CostModel(
            mode=cm.mode,
            spread_multiplier=1.5,
            commission_roundtrip_bps=cm.commission_roundtrip_bps * 1.5,
            auction_slippage_bps=cm.auction_slippage_bps * 1.5,
            short_borrow_annual_bps=cm.short_borrow_annual_bps,
            is_overnight=cm.is_overnight,
        )
        m_stress, _ = evaluate_trades(
            trades_df, full_dates, bench, cm_stress, name=name, period_label="STRESS_1.5X"
        )

        daily_curves[name] = d_all
        results.append(
            {
                "name": name,
                "cost_mode": cm.mode,
                "all": m_all.to_dict(),
                "is": m_is.to_dict(),
                "oos_2026": m_oos.to_dict(),
                "stress_1_5x": m_stress.to_dict(),
            }
        )

    results_sorted = sorted(results, key=lambda r: r["all"]["net_sharpe"], reverse=True)

    print("\n=== TRACK 2 MICROSTRUCTURE RESEARCH (FIXED RTH BBO + OFFICIAL NASDAQ CROSSES + SEC 8-K) ===")
    header = (
        f"{'Strategy':62s} | {'GrossS':>6s} | {'NetS':>6s} | {'IS_S':>6s} | {'OOS_S':>6s} | "
        f"{'1.5xS':>6s} | {'CAGR':>7s} | {'MaxDD':>7s} | {'BetaQ':>6s} | {'NetBp':>6s} | {'CostBp':>6s} | {'Trades':>6s}"
    )
    print(header)
    print("-" * len(header))
    for r in results_sorted:
        a, i, o, st = r["all"], r["is"], r["oos_2026"], r["stress_1_5x"]
        print(
            f"{r['name'][:62]:62s} | {a['gross_sharpe']:6.2f} | {a['net_sharpe']:6.2f} | "
            f"{i['net_sharpe']:6.2f} | {o['net_sharpe']:6.2f} | {st['net_sharpe']:6.2f} | "
            f"{a['net_cagr']*100:6.2f}% | {a['max_drawdown']*100:6.2f}% | "
            f"{a['beta_qqq']:6.3f} | {a['avg_net_bps_per_trade']:6.1f} | "
            f"{a['avg_cost_bps_per_trade']:6.1f} | {a['n_trades']:6d}"
        )

    # Save top daily curves & build correlation matrix among positive-Sharpe strategies
    pos_names = [r["name"] for r in results_sorted if r["all"]["net_sharpe"] > 0.2]
    corr_dict: dict = {}
    combo_summary: dict = {}
    if len(pos_names) >= 2:
        mat = pd.DataFrame({n: daily_curves[n]["net_ret"] for n in pos_names}).fillna(0.0)
        corr_mat = mat.corr().round(3)
        print("\n=== PAIRWISE CORRELATION AMONG POSITIVE-SHARPE TRACK 2 SLEEVES ===")
        print(corr_mat.to_string())
        corr_dict = corr_mat.to_dict()

        # Combine orthogonal positive-IS sleeves using strictly In-Sample inverse-vol weights (ZERO OOS peeking!)
        is_positive = [
            r["name"] for r in results_sorted
            if r["is"]["net_sharpe"] > 0.25 and r["all"]["n_trades"] >= 100
        ]
        # De-duplicate tightly correlated variants (keep highest-IS sleeve per correlation > 0.65 cluster)
        selected: list[str] = []
        for cand in is_positive:
            if not selected:
                selected.append(cand)
                continue
            max_c = max(abs(mat.loc[mat.index < "2026-01-01", cand].corr(mat.loc[mat.index < "2026-01-01", s])) for s in selected)
            if np.isnan(max_c) or max_c < 0.65:
                selected.append(cand)

        if len(selected) >= 2:
            sub_is = mat.loc[mat.index >= "2025-01-01"]
            is_slice = sub_is.loc[sub_is.index < "2026-01-01", selected]
            vols = is_slice.std(ddof=1).clip(lower=1e-4)
            inv_vol_w = (1.0 / vols) / (1.0 / vols).sum()
            port_ret = (sub_is[selected] * inv_vol_w).sum(axis=1)
            # Scale portfolio to 8% target annualized vol based strictly on IS vol
            is_port_vol = float(port_ret.loc[port_ret.index < "2026-01-01"].std(ddof=1) * np.sqrt(252.0))
            vol_scale = min(0.08 / max(is_port_vol, 1e-4), 3.0)
            scaled_ret = port_ret * vol_scale

            combo_all = _portfolio_stats(scaled_ret, bench["QQQ"], "ALL (2025-2026)")
            combo_is = _portfolio_stats(scaled_ret.loc[scaled_ret.index < "2026-01-01"], bench["QQQ"], "IS (2025)")
            combo_oos = _portfolio_stats(scaled_ret.loc[scaled_ret.index >= "2026-01-01"], bench["QQQ"], "OOS (2026)")
            combo_summary = {
                "selected_sleeves": selected,
                "is_inv_vol_weights": {k: round(float(v), 4) for k, v in inv_vol_w.items()},
                "vol_scale_factor": round(vol_scale, 3),
                "all": combo_all,
                "is": combo_is,
                "oos_2026": combo_oos,
            }
            print("\n=== COMBINED TRACK 2 MULTI-SLEEVE PORTFOLIO (IS-ONLY VOL WEIGHTING -> OOS 2026) ===")
            print("Selected orthogonal sleeves:", selected)
            print("IS weights:", combo_summary["is_inv_vol_weights"], f"(vol scale={vol_scale:.2f}x)")
            for lbl, st_d in [("ALL", combo_all), ("IS 2025", combo_is), ("OOS 2026", combo_oos)]:
                print(
                    f"  {lbl:10s}: Net Sharpe={st_d['sharpe']:.2f} | CAGR={st_d['cagr']*100:.2f}% | "
                    f"Vol={st_d['vol']*100:.2f}% | MaxDD={st_d['max_dd']*100:.2f}% | BetaQQQ={st_d['beta_qqq']:.3f}"
                )

    payload = {
        "panel_rows": len(panel),
        "n_symbols": int(panel["symbol"].nunique()),
        "date_range": [str(all_dates.min()), str(all_dates.max())],
        "benchmarks": {"qqq_full": qqq_stats, "qqq_oos_2026": qqq_oos_stats},
        "strategies": results_sorted,
        "correlations": corr_dict,
        "combined_portfolio": combo_summary,
    }
    REPORT_JSON_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    _write_markdown_report(payload, REPORT_MD_PATH)
    return payload


def _portfolio_stats(r: pd.Series, qqq: pd.Series, label: str) -> dict:
    r = r.dropna()
    eq = (1.0 + r).cumprod()
    yrs = max(len(r) / 252.0, 1e-6)
    cagr = float(eq.iloc[-1] ** (1.0 / yrs) - 1.0)
    vol = float(r.std(ddof=1) * np.sqrt(252.0))
    sharpe = float((r.mean() / r.std(ddof=1)) * np.sqrt(252.0)) if r.std(ddof=1) > 1e-12 else 0.0
    max_dd = float((eq / eq.cummax() - 1.0).min())
    aligned = pd.concat([r.rename("y"), qqq.rename("x")], axis=1).dropna()
    beta = float(np.cov(aligned["y"], aligned["x"], ddof=1)[0, 1] / np.var(aligned["x"], ddof=1)) if len(aligned) > 10 else 0.0
    return {
        "period": label,
        "cagr": round(cagr, 4),
        "vol": round(vol, 4),
        "sharpe": round(sharpe, 3),
        "max_dd": round(max_dd, 4),
        "beta_qqq": round(beta, 4),
    }


def _benchmark_summary(ret_series: pd.Series, name: str) -> dict:
    r = ret_series.dropna()
    if len(r) < 5:
        return {"name": name}
    eq = (1.0 + r).cumprod()
    yrs = len(r) / 252.0
    cagr = float(eq.iloc[-1] ** (1.0 / yrs) - 1.0)
    vol = float(r.std(ddof=1) * np.sqrt(252.0))
    sharpe = float((r.mean() / r.std(ddof=1)) * np.sqrt(252.0))
    max_dd = float((eq / eq.cummax() - 1.0).min())
    return {
        "name": name,
        "cagr": round(cagr, 4),
        "vol": round(vol, 4),
        "sharpe": round(sharpe, 3),
        "max_dd": round(max_dd, 4),
    }


def _write_markdown_report(payload: dict, out_path: Path) -> None:
    lines = [
        "# Track 2 Microstructure Research Report",
        "",
        f"- **Dataset**: Real Databento `EQUS.MINI` (`ohlcv-1m`, strict RTH `bbo-1m`) + `XNAS.ITCH` (`imbalance`, `statistics` Official Crosses) + Official SEC EDGAR 8-K/10-Q/10-K + Split/Dividend Adjustments",
        f"- **Coverage**: `{payload['date_range'][0]}` to `{payload['date_range'][1]}` ({payload['n_symbols']} symbols, {payload['panel_rows']:,} stock-days)",
        f"- **QQQ Benchmark (Full)**: CAGR `{payload['benchmarks']['qqq_full'].get('cagr', 0)*100:.2f}%`, Sharpe `{payload['benchmarks']['qqq_full'].get('sharpe', 0):.2f}`, MaxDD `{payload['benchmarks']['qqq_full'].get('max_dd', 0)*100:.2f}%`",
        "",
        "| Strategy | Gross Sharpe | Net Sharpe | IS Sharpe | OOS 2026 Sharpe | 1.5x Cost Sharpe | Net CAGR | MaxDD | Beta QQQ | Net bps/trade | Cost bps | Trades |",
        "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for r in payload["strategies"]:
        a, i, o, st = r["all"], r["is"], r["oos_2026"], r["stress_1_5x"]
        lines.append(
            f"| {r['name']} | {a['gross_sharpe']:.2f} | **{a['net_sharpe']:.2f}** | "
            f"{i['net_sharpe']:.2f} | **{o['net_sharpe']:.2f}** | {st['net_sharpe']:.2f} | "
            f"{a['net_cagr']*100:.2f}% | {a['max_drawdown']*100:.2f}% | {a['beta_qqq']:.3f} | "
            f"{a['avg_net_bps_per_trade']:.1f} | {a['avg_cost_bps_per_trade']:.1f} | {a['n_trades']} |"
        )
    combo = payload.get("combined_portfolio") or {}
    if combo:
        lines.extend(
            [
                "",
                "## Combined Multi-Sleeve Track 2 Portfolio (Strict IS-Only Vol Weighting)",
                f"- **Selected Orthogonal Sleeves**: `{combo['selected_sleeves']}`",
                f"- **IS Inverse-Vol Weights**: `{combo['is_inv_vol_weights']}` (Vol Scale `{combo['vol_scale_factor']}x`)",
                "",
                "| Period | Net Sharpe | Net CAGR | Ann. Vol | MaxDD | Beta vs QQQ |",
                "| :--- | ---: | ---: | ---: | ---: | ---: |",
            ]
        )
        for key in ("all", "is", "oos_2026"):
            d = combo[key]
            lines.append(
                f"| {d['period']} | **{d['sharpe']:.2f}** | {d['cagr']*100:.2f}% | {d['vol']*100:.2f}% | {d['max_dd']*100:.2f}% | {d['beta_qqq']:.3f} |"
            )
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    run_all_experiments(rebuild_panel=True)
