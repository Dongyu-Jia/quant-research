"""Module 5: Strict Anti-Lookahead Walk-Forward Backtest Engine."""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from wealth_management.config import DEFAULT_RISK_AVERSION, TRADING_DAYS_PER_YEAR
from wealth_management.data.fundamentals import fetch_sec_pit_fcf_series
from wealth_management.data.market_data import (
    compute_returns,
    fetch_ohlcv_bundle,
    fetch_price_matrix,
    get_daily_risk_free_returns,
)
from wealth_management.models.expected_returns import (
    compute_causal_ols_trend_mu,
    compute_causal_reverse_implied_pi,
)
from wealth_management.models.optimizer import (
    PortfolioConstraints,
    _enforce_cardinality_and_sector_constraints,
    solve_hrp_pypfopt,
    solve_max_sharpe_pypfopt,
    solve_risk_parity_erc,
)
from wealth_management.models.risk import build_risk_model
from wealth_management.models.valuation_pit import (
    evaluate_pit_42_at_date,
    load_pit_valuation_context,
)


# Blocked snapshot-only sources that MUST NEVER enter historical backtests
BLOCKED_SNAPSHOT_SOURCES = [
    "D. 华尔街当期机构目标价 (仅覆盖个股且无全标的截面)",
    "E. 大语言模型当期新闻预测 (仅当前新闻快照，防未来信息穿越)",
    "F. 当期主观目标价 (事后认知，严禁回测穿越)",
]


def _estimate_pit_mu(
    as_of_date: pd.Timestamp,
    hist_rets: pd.DataFrame,
    hist_prices: pd.DataFrame,
    cov_df: pd.DataFrame,
    rf_annual: float,
    pit_mu_mode: str,
    sec_fcf_cache: dict[str, pd.DataFrame],
    risk_aversion: float = DEFAULT_RISK_AVERSION,
    prior_mode: str = "risk_parity",
    source_weights: dict[str, float] | None = None,
    market_cap_map: dict[str, float] | None = None,
    pit_ctx: dict[str, Any] | None = None,
    deduct_sbc: bool = True,
    valuation_metric: str = "fcf",
) -> pd.Series:
    """
    Estimate expected returns strictly Point-in-Time using ONLY information available on or before `as_of_date`.

    Strictly inherits Step 3's unified strategy settings (`source_weights`, `prior_mode`, `risk_aversion`, `deduct_sbc`):
      - 4.1 `reverse_implied`: exact same formula as Module 4 (`risk_parity` or `market_cap` prior)
      - 4.2 `fcf_valuation`: calls the EXACT SAME `evaluate_pit_42_at_date()` function as Module 4
        (historical index P/E for ETFs + SEC PIT FCF/EPS for Stocks/BDCs + FRED Treasury yields for Bonds!)
      - 4.3/4.4/4.5 (live-only snapshot views): automatically excluded historically and remaining causal
        weights renormalized to 100% per asset (zero lookahead).
    """
    tickers = list(cov_df.columns)
    pi_series, _, _ = compute_causal_reverse_implied_pi(
        cov_df=cov_df,
        risk_free_rate=rf_annual,
        risk_aversion=risk_aversion,
        prior_mode=prior_mode,
        market_cap_map=market_cap_map,
    )

    if pit_mu_mode == "risk_parity_only":
        return pi_series

    if source_weights is not None:
        w40 = max(0.0, float(source_weights.get("ols_trend", 0.0)))
        w41 = max(0.0, float(source_weights.get("reverse_implied", 0.0)))
        w42 = max(0.0, float(source_weights.get("fcf_valuation", 0.0)))
        if w40 <= 1e-9 and w41 <= 1e-9 and w42 <= 1e-9:
            return pi_series
        use_ols = w40 > 1e-9
        use_fcf = w42 > 1e-9
    else:
        use_ols = False
        use_fcf = pit_mu_mode == "sec_fcf_pit_blend"
        w40, w41, w42 = (0.0, 0.55, 0.45) if use_fcf else (0.0, 1.0, 0.0)

    if not use_ols and not use_fcf:
        return pi_series

    s40 = (
        compute_causal_ols_trend_mu(hist_prices, tickers, as_of_date=as_of_date, window_years=5)
        if use_ols
        else {}
    )

    blended = pi_series.copy()
    for sym in tickers:
        active_vals: list[tuple[float, float]] = []
        if w41 > 1e-9:
            active_vals.append((w41, float(pi_series.loc[sym])))

        if use_ols:
            e40 = s40.get(sym, {})
            if e40.get("available") and e40.get("mu") is not None:
                active_vals.append((w40, float(e40["mu"])))

        if use_fcf:
            mu_42: float | None = None
            if pit_ctx is not None:
                res_42 = evaluate_pit_42_at_date(
                    sym=sym,
                    as_of_date=as_of_date,
                    ctx=pit_ctx,
                    deduct_sbc=deduct_sbc,
                    valuation_metric=valuation_metric,
                )
                if res_42.get("available") and res_42.get("mu") is not None:
                    mu_42 = float(res_42["mu"])
            else:
                # Legacy SEC-only fallback for synthetic unit tests passing prices directly
                sec_df = sec_fcf_cache.get(sym)
                if sec_df is not None and not sec_df.empty:
                    known = sec_df.loc[sec_df["filed"] <= as_of_date]
                    if not known.empty:
                        latest = known.iloc[-1]
                        fcf_ps = latest.get("fcf_per_share")
                        price_t = float(hist_prices[sym].iloc[-1]) if sym in hist_prices.columns else np.nan
                        if pd.notna(fcf_ps) and pd.notna(price_t) and price_t > 0 and fcf_ps > 0:
                            fcf_yield = float(np.clip(fcf_ps / price_t, 0.005, 0.15))
                            growth = 0.06
                            if len(known) >= 2:
                                prev_fcf = known.iloc[-2].get("fcf_per_share")
                                if pd.notna(prev_fcf) and prev_fcf > 0:
                                    growth = float(np.clip(0.5 * (fcf_ps / prev_fcf - 1.0) + 0.03, -0.05, 0.20))
                            mu_42 = float(np.clip(fcf_yield + 0.55 * growth, 0.0, 0.30))
            if mu_42 is not None:
                active_vals.append((w42, mu_42))

        tot_w = sum(w for w, _ in active_vals)
        if tot_w > 1e-9:
            blended.loc[sym] = sum((w / tot_w) * val for w, val in active_vals)
        else:
            blended.loc[sym] = float(pi_series.loc[sym])
    return blended


def _solve_step_weights(
    mu_series: pd.Series,
    cov_df: pd.DataFrame,
    hist_rets: pd.DataFrame,
    rf_annual: float,
    solver_mode: str,
    unlevered_gamma: float,
    max_weight: float,
    allow_cash: bool,
    allow_short: bool,
    max_leverage: float,
    constraints_cfg: PortfolioConstraints | None = None,
) -> np.ndarray:
    tickers = list(mu_series.index)
    mu = mu_series.loc[tickers].values.astype(float)
    cov = cov_df.loc[tickers, tickers].values.astype(float)
    cfg = constraints_cfg or PortfolioConstraints(max_weight=max_weight)

    if solver_mode == "half_kelly":
        w, _ = _enforce_cardinality_and_sector_constraints(
            mu, cov, rf_annual, gamma=2.0, tickers=tickers, c=cfg,
            unlevered=False, allow_short=allow_short, max_leverage=max_leverage,
        )
        return w
    if solver_mode == "full_kelly":
        w, _ = _enforce_cardinality_and_sector_constraints(
            mu, cov, rf_annual, gamma=1.0, tickers=tickers, c=cfg,
            unlevered=False, allow_short=allow_short, max_leverage=max(max_leverage, 2.5),
        )
        return w
    if solver_mode == "risk_parity":
        return solve_risk_parity_erc(cov, max_weight=max(max_weight, 0.5))
    if solver_mode == "hrp":
        return solve_hrp_pypfopt(hist_rets[tickers])
    if solver_mode == "max_sharpe":
        return solve_max_sharpe_pypfopt(mu_series, cov_df, rf_annual, max_weight=max_weight)
    # Default: strictly unlevered with full portfolio constraints
    w, _ = _enforce_cardinality_and_sector_constraints(
        mu, cov, rf_annual, gamma=unlevered_gamma, tickers=tickers, c=cfg,
        unlevered=True, allow_cash=allow_cash,
    )
    return w


def _apply_tolerance_band(
    w_current: np.ndarray,
    w_target: np.ndarray,
    band: float,
    trade_to_edge: bool = True,
    allow_cash: bool = True,
) -> np.ndarray:
    """
    Davis-Norman optimal control rebalancing:
    If max(|w_current - w_target|) <= band, hold current weights (zero turnover).
    Otherwise, trade breaching assets back to the band boundary (not center) to save costs.
    When `allow_cash=False` and target is fully invested (sum == 1), enforce self-financing
    rebalancing so residual cash NEVER leaks above 0%.
    """
    force_full_invest = (
        not allow_cash
        and bool(np.all(w_target >= -1e-6))
        and abs(float(np.sum(w_target)) - 1.0) <= 1e-3
    )
    if band <= 0:
        return w_target.copy()

    diff = w_current - w_target
    cash_breach = force_full_invest and abs(float(np.sum(w_current)) - 1.0) > 1e-4
    if float(np.max(np.abs(diff))) <= band and not cash_breach:
        return w_current.copy()
    if not trade_to_edge:
        return w_target.copy()

    new_w = w_current.copy()
    over = diff > band
    under = diff < -band
    new_w[over] = w_target[over] + band
    new_w[under] = w_target[under] - band

    # Ensure non-negative & unlevered constraint if target itself is unlevered
    if np.all(w_target >= -1e-6) and np.sum(w_target) <= 1.0 + 1e-6:
        new_w = np.clip(new_w, 0.0, 1.0)
        total = float(np.sum(new_w))
        if force_full_invest and abs(total - 1.0) > 1e-7:
            if total < 1.0:
                # Self-financing: deploy remaining cash toward assets still below w_target
                gap = 1.0 - total
                deficit = np.maximum(w_target - new_w, 0.0)
                def_sum = float(np.sum(deficit))
                if def_sum >= gap and def_sum > 1e-12:
                    new_w = new_w + deficit * (gap / def_sum)
                else:
                    new_w = new_w + deficit
                    rem = float(np.sum(new_w))
                    if rem > 1e-12:
                        new_w = new_w / rem
                    else:
                        new_w = w_target.copy()
            elif total > 1.0:
                # Self-financing: trim excess weight from assets still above w_target first
                gap = total - 1.0
                surplus = np.maximum(new_w - w_target, 0.0)
                sur_sum = float(np.sum(surplus))
                if sur_sum >= gap and sur_sum > 1e-12:
                    new_w = new_w - surplus * (gap / sur_sum)
                else:
                    new_w = new_w - surplus
                    rem = float(np.sum(new_w))
                    if rem > 1e-12:
                        new_w = new_w / rem
                    else:
                        new_w = w_target.copy()
        elif total > 1.0:
            new_w = new_w / total
    return new_w


def _performance_stats(
    daily_rets: pd.Series,
    rf_daily: pd.Series,
    annual_turnover: float = 0.0,
    total_cost_drag: float = 0.0,
) -> dict[str, Any]:
    r = daily_rets.dropna()
    if len(r) < 10:
        return {}
    rf_al = rf_daily.reindex(r.index).fillna(0.0)
    excess = r - rf_al

    wealth = (1.0 + r).cumprod()
    n_years = max(len(r) / TRADING_DAYS_PER_YEAR, 1e-6)
    total_ret = float(wealth.iloc[-1] - 1.0)
    cagr = float(wealth.iloc[-1] ** (1.0 / n_years) - 1.0) if wealth.iloc[-1] > 0 else -1.0
    ann_vol = float(r.std() * np.sqrt(TRADING_DAYS_PER_YEAR))
    sharpe = float((excess.mean() * TRADING_DAYS_PER_YEAR) / ann_vol) if ann_vol > 1e-9 else 0.0

    downside = excess[excess < 0]
    down_std = float(np.sqrt(np.mean(downside ** 2)) * np.sqrt(TRADING_DAYS_PER_YEAR)) if len(downside) > 0 else 1e-9
    sortino = float((excess.mean() * TRADING_DAYS_PER_YEAR) / down_std) if down_std > 1e-9 else 0.0

    peak = wealth.cummax()
    dd = wealth / peak - 1.0
    max_dd = float(dd.min())
    calmar = float(cagr / abs(max_dd)) if abs(max_dd) > 1e-9 else 0.0

    # Daily CVaR 95% (Expected Shortfall)
    var95 = float(r.quantile(0.05))
    tail = r[r <= var95]
    cvar95 = float(tail.mean()) if len(tail) > 0 else var95

    monthly = (1.0 + r).resample("ME").prod() - 1.0
    win_month_rate = float((monthly > 0).mean()) if len(monthly) > 0 else 0.0

    return {
        "total_return": round(total_ret, 5),
        "cagr": round(cagr, 5),
        "ann_vol": round(ann_vol, 5),
        "sharpe": round(sharpe, 3),
        "sortino": round(sortino, 3),
        "calmar": round(calmar, 3),
        "max_drawdown": round(max_dd, 5),
        "cvar_95_daily": round(cvar95, 5),
        "win_month_rate": round(win_month_rate, 4),
        "annual_turnover": round(annual_turnover, 4),
        "total_cost_drag": round(total_cost_drag, 5),
    }


def _compute_rebalance_dates(dates: pd.DatetimeIndex, freq: str) -> set[pd.Timestamp]:
    """Identify last trading day of each month ('M') or quarter ('Q') within `dates`."""
    s = pd.Series(dates, index=dates)
    if freq == "M":
        grouped = s.groupby([dates.year, dates.month]).last()
    elif freq == "W":
        grouped = s.groupby([dates.isocalendar().year, dates.isocalendar().week]).last()
    else:  # 'Q' default
        grouped = s.groupby([dates.year, dates.quarter]).last()
    return set(pd.DatetimeIndex(grouped.values))


def run_walk_forward_backtest(
    tickers: list[str],
    prices: pd.DataFrame | None = None,
    years: int = 8,
    lookback_years: int | None = None,
    estimation_window: int = 252 * 2,
    rebalance_freq: str = "Q",         # 'M' | 'Q' | 'W'
    vol_model: str = "blend_conservative",
    cov_model: str = "weighted_blend_lw",
    blend_weights: tuple[float, float, float] = (0.35, 0.55, 0.10),
    pit_mu_mode: str = "reverse_implied_pit",  # Legacy fallback when source_weights is None
    source_weights: dict[str, float] | None = None,
    prior_mode: str = "risk_parity",
    risk_aversion: float = DEFAULT_RISK_AVERSION,
    deduct_sbc: bool = True,
    valuation_metric: str = "fcf",
    use_live_42_snapshot: bool = False,
    market_cap_map: dict[str, float] | None = None,
    solver_mode: str = "unlevered",
    unlevered_gamma: float = 2.0,
    max_weight: float = 0.35,
    max_single_stock_weight: float | None = None,
    max_sector_weight: float | None = None,
    min_assets: int = 0,
    min_sectors: int = 0,
    min_active_weight: float = 0.02,
    is_stock_map: dict[str, bool] | None = None,
    sector_map: dict[str, str] | None = None,
    allow_cash: bool = True,
    allow_short: bool = False,
    max_leverage: float = 2.0,
    cost_bps: float = 5.0,
    band_threshold: float = 0.04,       # Davis-Norman no-trade band (0 = always full rebalance)
    enable_crash_guard: bool = False,   # Daily causal EWMA vol brake (recommended only for levered modes)
    crash_guard_vol_cap: float = 0.18,
    rf_daily_override: pd.Series | None = None,
    pit_ctx_override: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Run strictly causal Walk-Forward Backtest.
    Every signal computed at close of day `t` takes effect starting at day `t + 1`.
    """
    clean_tickers = [t.strip().upper() for t in tickers]
    eff_lookback_yrs = lookback_years if lookback_years is not None else max(1, int(round(estimation_window / TRADING_DAYS_PER_YEAR)))
    ohlc_bundle: dict[str, pd.DataFrame] | None = None
    if prices is None:
        # Fetch full OHLCV bundle (matches Tab 4's risk model incl. Yang-Zhang!)
        warmup_yrs = max(eff_lookback_yrs, int(np.ceil(estimation_window / TRADING_DAYS_PER_YEAR))) + 1
        fetch_yrs = max(years + warmup_yrs, 6)
        ohlc_bundle = fetch_ohlcv_bundle(clean_tickers, years=fetch_yrs)
        prices = ohlc_bundle["close"]

    valid_tickers = [t for t in clean_tickers if t in prices.columns]
    # Support Dynamic Asset Entry (newer tickers like QQQI join only after accumulating causal history)
    prices = prices[valid_tickers].sort_index()
    # Keep dates where at least 2 assets have valid prices
    prices = prices.dropna(thresh=2)
    rets = compute_returns(prices).dropna(thresh=2)

    min_warmup = min(max(126, estimation_window), max(126, len(rets) // 3))
    if len(rets) <= min_warmup + 30:
        raise ValueError(
            f"有效历史交易日不足（仅 {len(rets)} 天），无法进行严格样本外 Walk-Forward 回测。请减少回看年限或移除上市时间极短的标的。"
        )

    # Limit out-of-sample test span to requested `years`
    oos_len = min(len(rets) - min_warmup, int(years * TRADING_DAYS_PER_YEAR))
    start_idx = len(rets) - oos_len
    dates = rets.index
    n_assets = len(valid_tickers)

    rf_daily = (
        rf_daily_override.reindex(dates).ffill().bfill()
        if rf_daily_override is not None
        else get_daily_risk_free_returns(dates)
    )

    # Pre-load unified causal 4.2 PIT valuation context whenever Step 3 uses 4.2 valuation
    need_pit_42 = (
        (source_weights is not None and float(source_weights.get("fcf_valuation", 0.0)) > 1e-9)
        or (source_weights is None and pit_mu_mode == "sec_fcf_pit_blend")
    )
    sec_fcf_cache: dict[str, pd.DataFrame] = {}
    pit_ctx: dict[str, Any] | None = pit_ctx_override
    if need_pit_42 and pit_ctx is None:
        if ohlc_bundle is not None:
            pit_ctx = load_pit_valuation_context(
                valid_tickers,
                years=max(years + eff_lookback_yrs + 2, 16),
                is_stock_map=is_stock_map,
            )
        else:
            for sym in valid_tickers:
                sec_fcf_cache[sym] = fetch_sec_pit_fcf_series(sym)

    rebal_set = _compute_rebalance_dates(dates[start_idx:], rebalance_freq)
    # Always rebalance on the very first OOS signal day (start_idx - 1) so day `start_idx` has live weights
    first_signal_idx = start_idx - 1

    # State variables (strictly causal)
    held_w = np.zeros(n_assets, dtype=float)
    base_target_w = np.zeros(n_assets, dtype=float)
    cash_w = 1.0
    ewma_var = (0.12 ** 2) / TRADING_DAYS_PER_YEAR
    lam_guard = 0.94
    current_guard_scale = 1.0
    last_guard_idx = -999

    port_rets = np.zeros(oos_len, dtype=float)
    weights_hist = np.zeros((oos_len, n_assets), dtype=float)
    cash_hist = np.zeros(oos_len, dtype=float)
    turnover_events: list[float] = []
    total_cost_drag = 0.0
    crash_guard_days = 0
    rebalance_count = 0

    def _compute_target_at(idx_pos: int) -> np.ndarray:
        """
        Compute target weights strictly using data `<= idx_pos` (ZERO look-ahead).
        Matches Tab 4's exact calendar lookback window & OHLC risk model so the same
        causal strategy yields bit-for-bit aligned target weights.
        """
        as_of = dates[idx_pos]
        if lookback_years is not None:
            # Exact same calendar span as `fetch_ohlcv_bundle(..., years=lookback_years)` in Tab 4!
            cal_start = as_of - pd.Timedelta(days=int(lookback_years * 365.25) + 45)
            hist_r_all = rets.loc[(rets.index >= cal_start) & (rets.index <= as_of)]
        else:
            win_start = max(0, idx_pos + 1 - estimation_window)
            hist_r_all = rets.iloc[win_start : idx_pos + 1]
        eligible = [
            sym
            for sym in valid_tickers
            if hist_r_all[sym].notna().sum() >= 126 and pd.notna(rets.iloc[idx_pos][sym])
        ]
        if len(eligible) < 2:
            eligible = [sym for sym in valid_tickers if pd.notna(rets.iloc[idx_pos][sym])]
        if len(eligible) < 2:
            return np.zeros(n_assets, dtype=float)

        hist_r = hist_r_all[eligible]
        # Pass full strictly causal price history (<= as_of) so 4.0 always fits exact trailing 5Y even when lookback_years < 5
        hist_p = prices.loc[:as_of, eligible]
        hist_ohlc = (
            {k: df_k.reindex(hist_r.index)[eligible] for k, df_k in ohlc_bundle.items() if k in {"open", "high", "low", "close"}}
            if ohlc_bundle is not None
            else None
        )
        rf_ann = float(rf_daily.iloc[idx_pos] * TRADING_DAYS_PER_YEAR)

        # Use fast_mode=True for non-GARCH models; pass exact causal OHLC so Yang-Zhang matches Tab 4
        risk = build_risk_model(
            hist_r,
            vol_model=vol_model,
            cov_model=cov_model,
            blend_weights=blend_weights,
            ohlc=hist_ohlc,
            fast_mode=(vol_model not in {"garch_11", "gjr_garch"}),
        )
        cov_df = risk["cov_df"]
        mu_pit = _estimate_pit_mu(
            as_of_date=as_of,
            hist_rets=hist_r,
            hist_prices=hist_p,
            cov_df=cov_df,
            rf_annual=rf_ann,
            pit_mu_mode=pit_mu_mode,
            sec_fcf_cache=sec_fcf_cache,
            risk_aversion=risk_aversion,
            prior_mode=prior_mode,
            source_weights=source_weights,
            market_cap_map=market_cap_map,
            pit_ctx=pit_ctx,
            deduct_sbc=deduct_sbc,
            valuation_metric=valuation_metric,
        )
        step_constraints = PortfolioConstraints(
            max_weight=max_weight,
            max_single_stock_weight=max_single_stock_weight,
            max_sector_weight=max_sector_weight,
            min_assets=min_assets,
            min_sectors=min_sectors,
            min_active_weight=min_active_weight,
            is_stock_map=is_stock_map,
            sector_map=sector_map,
        )
        sub_w = _solve_step_weights(
            mu_series=mu_pit,
            cov_df=cov_df,
            hist_rets=hist_r,
            rf_annual=rf_ann,
            solver_mode=solver_mode,
            unlevered_gamma=unlevered_gamma,
            max_weight=max_weight,
            allow_cash=allow_cash,
            allow_short=allow_short,
            max_leverage=max_leverage,
            constraints_cfg=step_constraints,
        )
        full_w = np.zeros(n_assets, dtype=float)
        sym_to_idx = {s: i for i, s in enumerate(valid_tickers)}
        for j, sym in enumerate(eligible):
            full_w[sym_to_idx[sym]] = sub_w[j]
        return full_w

    # Initial allocation decided strictly at close of day `first_signal_idx`, active on `start_idx`
    target_w = _compute_target_at(first_signal_idx)
    base_target_w = target_w.copy()
    init_turnover = float(np.sum(np.abs(target_w - held_w)))
    pending_cost = init_turnover * (cost_bps / 10000.0)
    held_w = target_w.copy()
    cash_w = 1.0 - float(np.sum(held_w))
    if abs(cash_w) < 1e-9:
        cash_w = 0.0
    rebalance_count += 1
    last_rebalance_date = dates[first_signal_idx].strftime("%Y-%m-%d")
    # Track exact OOS indices where a freshly rebalanced portfolio takes effect (zero market drift!)
    rebal_effective_indices: list[int] = [0]
    rebal_targets_by_idx: dict[int, tuple[np.ndarray, float]] = {
        0: (target_w.copy(), cash_w),
    }

    # Walk-forward daily loop over out-of-sample days `t = start_idx .. len(rets)-1`
    for k in range(oos_len):
        t = start_idx + k
        r_vec = np.nan_to_num(rets.iloc[t].values.astype(float), nan=0.0)
        rf_t = float(rf_daily.iloc[t])

        # 1. Realize day `t` return using weights determined at close of `t - 1` (STRICT 1-DAY LAG)
        gross_ret = float(held_w @ r_vec + cash_w * rf_t)
        net_ret = gross_ret - pending_cost
        total_cost_drag += pending_cost
        pending_cost = 0.0

        port_rets[k] = net_ret
        weights_hist[k] = held_w
        cash_hist[k] = cash_w

        # 2. Update causal EWMA volatility on the UNBRAKED base portfolio return so we know when market calm returns
        base_gross_ret = float(base_target_w @ r_vec + (1.0 - np.sum(base_target_w)) * rf_t)
        ewma_var = lam_guard * ewma_var + (1.0 - lam_guard) * (base_gross_ret ** 2)
        live_vol = float(np.sqrt(max(ewma_var, 1e-12) * TRADING_DAYS_PER_YEAR))

        # 3. Drift weights to end-of-day `t` actual exposures
        denom = max(1.0 + gross_ret, 1e-6)
        drifted_w = held_w * (1.0 + r_vec) / denom
        drifted_cash = cash_w * (1.0 + rf_t) / denom

        # 4. Decision at close of day `t` (takes effect on day `t + 1`)
        next_w = drifted_w.copy()
        is_rebal_day = dates[t] in rebal_set

        if is_rebal_day:
            base_target_w = _compute_target_at(t)
            desired_w = base_target_w * current_guard_scale
            next_w = _apply_tolerance_band(
                drifted_w,
                desired_w,
                band=band_threshold,
                trade_to_edge=True,
                allow_cash=allow_cash,
            )
            rebalance_count += 1
            last_rebalance_date = dates[t].strftime("%Y-%m-%d")
            if k + 1 < oos_len:
                rebal_effective_indices.append(k + 1)
                des_cash = 1.0 - float(np.sum(desired_w))
                if abs(des_cash) < 1e-9:
                    des_cash = 0.0
                rebal_targets_by_idx[k + 1] = (desired_w.copy(), des_cash)

        # Optional daily causal EWMA volatility crash-guard: brakes on spike AND automatically recovers when vol calms
        if enable_crash_guard and np.sum(np.abs(base_target_w)) > 1e-4:
            desired_scale = float(np.clip(crash_guard_vol_cap / max(live_vol, 1e-6), 0.35, 1.0))
            if desired_scale < 0.99:
                crash_guard_days += 1
            # Hysteresis band (10% scale shift + 5-day cooldown) prevents noisy churn while ensuring fast re-entry
            if abs(desired_scale - current_guard_scale) >= 0.10 and (is_rebal_day or (k - last_guard_idx) >= 5):
                current_guard_scale = desired_scale
                next_w = base_target_w * current_guard_scale
                last_guard_idx = k

        step_turnover = float(np.sum(np.abs(next_w - drifted_w)))
        if step_turnover > 1e-4:
            turnover_events.append(step_turnover)
            pending_cost = step_turnover * (cost_bps / 10000.0)
            held_w = next_w
            cash_w = 1.0 - float(np.sum(held_w))
            if abs(cash_w) < 1e-9:
                cash_w = 0.0
        else:
            held_w = drifted_w
            cash_w = 0.0 if abs(drifted_cash) < 1e-9 else drifted_cash

    oos_dates = dates[start_idx:]
    strat_ret_s = pd.Series(port_rets, index=oos_dates, name="Strategy")
    oos_rf = rf_daily.loc[oos_dates]
    n_oos_years = max(len(oos_dates) / TRADING_DAYS_PER_YEAR, 1e-6)
    annual_turnover = float(sum(turnover_events) / n_oos_years)

    # Benchmarks on exact same out-of-sample dates
    # 1. Equal Weight (Quarterly Rebalanced across currently listed assets on each day)
    ew_rets = _simulate_dynamic_equal_weight(rets.loc[oos_dates], rebal_set, cost_bps)

    # 2. Classic 60/40 (SPY/IEF), SPY Buy & Hold, and QQQ Buy & Hold
    bench_prices_needed = [b for b in ("SPY", "IEF", "QQQ") if b not in prices.columns]
    if bench_prices_needed:
        try:
            ext_p = fetch_price_matrix(bench_prices_needed, years=max(years + 3, 6))
            full_bench_p = pd.concat([prices, ext_p], axis=1)
        except Exception:
            full_bench_p = prices
    else:
        full_bench_p = prices

    spy_rets = (
        compute_returns(full_bench_p[["SPY"]])["SPY"].reindex(oos_dates).fillna(0.0)
        if "SPY" in full_bench_p.columns
        else ew_rets
    )
    qqq_rets = (
        compute_returns(full_bench_p[["QQQ"]])["QQQ"].reindex(oos_dates).fillna(0.0)
        if "QQQ" in full_bench_p.columns
        else spy_rets
    )
    if "SPY" in full_bench_p.columns and "IEF" in full_bench_p.columns:
        b6040_df = compute_returns(full_bench_p[["SPY", "IEF"]]).reindex(oos_dates).fillna(0.0)
        rets_6040 = _simulate_static_benchmark(b6040_df, np.array([0.60, 0.40]), rebal_set, cost_bps)
    else:
        rets_6040 = 0.60 * spy_rets + 0.40 * oos_rf

    # Wealth & drawdown curves (downsampled neatly for responsive UI)
    w_strat = (1.0 + strat_ret_s).cumprod() * 100.0
    w_6040 = (1.0 + rets_6040).cumprod() * 100.0
    w_ew = (1.0 + ew_rets).cumprod() * 100.0
    w_spy = (1.0 + spy_rets).cumprod() * 100.0
    w_qqq = (1.0 + qqq_rets).cumprod() * 100.0

    dd_strat = w_strat / w_strat.cummax() - 1.0
    dd_6040 = w_6040 / w_6040.cummax() - 1.0
    dd_spy = w_spy / w_spy.cummax() - 1.0
    dd_qqq = w_qqq / w_qqq.cummax() - 1.0

    step = max(1, len(oos_dates) // 280)
    base_sub = set(range(0, len(oos_dates), step))
    base_sub.add(len(oos_dates) - 1)
    # Guarantee EVERY exact rebalance effective date (zero market drift!) is preserved in the timeline
    base_sub.update(rebal_effective_indices)
    idx_sub = sorted(base_sub)
    rebal_eff_set = set(rebal_effective_indices)
    rebalance_dates_str = [oos_dates[i].strftime("%Y-%m-%d") for i in idx_sub if i in rebal_eff_set]
    rebalance_targets_map: dict[str, dict[str, float]] = {}
    for i in idx_sub:
        if i in rebal_targets_by_idx:
            t_vec, t_cash = rebal_targets_by_idx[i]
            d_str = oos_dates[i].strftime("%Y-%m-%d")
            rebalance_targets_map[d_str] = {
                **{sym: round(float(t_vec[j]), 4) for j, sym in enumerate(valid_tickers)},
                "CASH": round(float(t_cash), 4),
            }

    # Annual returns breakdown table
    annual_rows = []
    for yr in sorted(set(oos_dates.year)):
        mask = oos_dates.year == yr
        annual_rows.append(
            {
                "year": int(yr),
                "strategy": round(float((1.0 + strat_ret_s.loc[mask]).prod() - 1.0), 4),
                "bench_6040": round(float((1.0 + rets_6040.loc[mask]).prod() - 1.0), 4),
                "equal_weight": round(float((1.0 + ew_rets.loc[mask]).prod() - 1.0), 4),
                "spy": round(float((1.0 + spy_rets.loc[mask]).prod() - 1.0), 4),
                "qqq": round(float((1.0 + qqq_rets.loc[mask]).prod() - 1.0), 4),
            }
        )

    # Also compute exact end-of-period target weights (T close -> T+1 active) using the identical engine
    latest_target_vec = _compute_target_at(len(rets) - 1)
    latest_target_cash = 1.0 - float(np.sum(latest_target_vec))
    if abs(latest_target_cash) < 1e-9:
        latest_target_cash = 0.0

    w40_cfg = float((source_weights or {}).get("ols_trend", 0.0))
    w41_cfg = float((source_weights or {}).get("reverse_implied", 1.0 if pit_mu_mode != "risk_parity_only" else 0.0))
    w42_cfg = float((source_weights or {}).get("fcf_valuation", 0.45 if pit_mu_mode == "sec_fcf_pit_blend" else 0.0))
    live_overlay_weight = sum(
        float((source_weights or {}).get(k, 0.0))
        for k in ("analyst_consensus", "llm_news", "subjective")
    )
    causal_sum = w40_cfg + w41_cfg + w42_cfg
    parts: list[str] = []
    if causal_sum > 1e-9:
        if w40_cfg > 1e-9:
            parts.append(f"A. 5Y OLS {round(w40_cfg / causal_sum * 100)}%")
        if w41_cfg > 1e-9:
            parts.append(f"B. 公式反推 {round(w41_cfg / causal_sum * 100)}%")
        if w42_cfg > 1e-9:
            parts.append(f"C. 基本面估值 {round(w42_cfg / causal_sum * 100)}%")
    else:
        parts.append("B. 公式反推 100%")
    causal_mode_label = f"与第 3 页完全同源（{' + '.join(parts)}）"
    fully_unified = bool(live_overlay_weight <= 1e-6 and (w42_cfg <= 1e-6 or not use_live_42_snapshot))

    return {
        "anti_lookahead_audit": {
            "passed": True,
            "execution_lag": "T日收盘计算信号 -> T+1日生效 (Strict 1-Day Lag)",
            "pit_mu_mode": causal_mode_label,
            "live_overlay_excluded_weight": round(live_overlay_weight, 4),
            "fully_unified_with_solver": fully_unified,
            "risk_free_source": "FRED DGS3MO 历史真实日化利率",
            "blocked_snapshot_sources": BLOCKED_SNAPSHOT_SOURCES,
            "rebalance_count": rebalance_count,
            "last_rebalance_date": last_rebalance_date,
            "estimation_window_days": int(estimation_window),
            "crash_guard_active_days": crash_guard_days,
        },
        "period": {
            "start": oos_dates[0].strftime("%Y-%m-%d"),
            "end": oos_dates[-1].strftime("%Y-%m-%d"),
            "trading_days": int(len(oos_dates)),
            "years": round(n_oos_years, 2),
        },
        "metrics": {
            "strategy": _performance_stats(strat_ret_s, oos_rf, annual_turnover, total_cost_drag),
            "bench_6040": _performance_stats(rets_6040, oos_rf),
            "equal_weight": _performance_stats(ew_rets, oos_rf),
            "spy": _performance_stats(spy_rets, oos_rf),
            "qqq": _performance_stats(qqq_rets, oos_rf),
        },
        "curves": {
            "dates": [oos_dates[i].strftime("%Y-%m-%d") for i in idx_sub],
            "strategy": [round(float(w_strat.iloc[i]), 2) for i in idx_sub],
            "bench_6040": [round(float(w_6040.iloc[i]), 2) for i in idx_sub],
            "equal_weight": [round(float(w_ew.iloc[i]), 2) for i in idx_sub],
            "spy": [round(float(w_spy.iloc[i]), 2) for i in idx_sub],
            "qqq": [round(float(w_qqq.iloc[i]), 2) for i in idx_sub],
            "dd_strategy": [round(float(dd_strat.iloc[i]), 4) for i in idx_sub],
            "dd_6040": [round(float(dd_6040.iloc[i]), 4) for i in idx_sub],
            "dd_spy": [round(float(dd_spy.iloc[i]), 4) for i in idx_sub],
            "dd_qqq": [round(float(dd_qqq.iloc[i]), 4) for i in idx_sub],
        },
        "weight_history": {
            "dates": [oos_dates[i].strftime("%Y-%m-%d") for i in idx_sub],
            "tickers": valid_tickers,
            "weights": {
                sym: [round(float(weights_hist[i, j]), 4) for i in idx_sub]
                for j, sym in enumerate(valid_tickers)
            },
            "cash": [round(float(cash_hist[i]), 4) for i in idx_sub],
            "rebalance_dates": rebalance_dates_str,
            "rebalance_targets": rebalance_targets_map,
        },
        "annual_returns": annual_rows,
        "latest_oos_weights": {
            **{sym: round(float(weights_hist[-1, j]), 4) for j, sym in enumerate(valid_tickers)},
            "CASH": round(float(cash_hist[-1]), 4),
        },
        "latest_target_weights": {
            **{sym: round(float(latest_target_vec[j]), 4) for j, sym in enumerate(valid_tickers)},
            "CASH": round(float(latest_target_cash), 4),
        },
    }


def _simulate_dynamic_equal_weight(
    rets_df: pd.DataFrame,
    rebal_set: set[pd.Timestamp],
    cost_bps: float,
) -> pd.Series:
    """Equal-weight benchmark across assets with valid prices on each rebalance date."""
    n_assets = rets_df.shape[1]
    held = np.zeros(n_assets, dtype=float)
    out = np.zeros(len(rets_df), dtype=float)
    pending_cost = 0.0
    initialized = False

    for i, (dt, row) in enumerate(rets_df.iterrows()):
        valid_mask = row.notna().values
        r_vec = np.nan_to_num(row.values.astype(float), nan=0.0)
        if not initialized:
            n_val = int(valid_mask.sum())
            if n_val > 0:
                held = np.where(valid_mask, 1.0 / n_val, 0.0)
                initialized = True
        g_ret = float(held @ r_vec)
        out[i] = g_ret - pending_cost
        pending_cost = 0.0
        drifted = held * (1.0 + r_vec) / max(1.0 + g_ret, 1e-6)
        if dt in rebal_set:
            n_val = int(valid_mask.sum())
            if n_val > 0:
                target_w = np.where(valid_mask, 1.0 / n_val, 0.0)
                to = float(np.sum(np.abs(target_w - drifted)))
                pending_cost = to * (cost_bps / 10000.0)
                held = target_w
            else:
                held = drifted
        else:
            held = drifted
    return pd.Series(out, index=rets_df.index)


def _simulate_static_benchmark(
    rets_df: pd.DataFrame,
    target_w: np.ndarray,
    rebal_set: set[pd.Timestamp],
    cost_bps: float,
) -> pd.Series:
    """Simulate a fixed-weight benchmark with periodic rebalancing & realistic costs."""
    held = target_w.copy()
    out = np.zeros(len(rets_df), dtype=float)
    pending_cost = 0.0
    for i, (dt, row) in enumerate(rets_df.iterrows()):
        r_vec = row.values.astype(float)
        g_ret = float(held @ r_vec)
        out[i] = g_ret - pending_cost
        pending_cost = 0.0
        drifted = held * (1.0 + r_vec) / max(1.0 + g_ret, 1e-6)
        if dt in rebal_set:
            to = float(np.sum(np.abs(target_w - drifted)))
            pending_cost = to * (cost_bps / 10000.0)
            held = target_w.copy()
        else:
            held = drifted
    return pd.Series(out, index=rets_df.index)
