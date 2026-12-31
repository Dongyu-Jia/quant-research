"""Trend + Volatility Predictive Envelope Model (3-Year Train -> 8-Year Strict OOS).

Directly implements the core predictive hypothesis:
  Predict next H-day expected return (drift), realized volatility, and
  asymmetric Lower/Upper bounds using:
    1. Long-Term Trend  (12-1m momentum, dist to EMA200, 120d trend t-stat, market trend)
    2. Short-Term Trend (5d / 10d / 20d vol-normalized returns, dist to EMA20)
    3. Volatility       (HAR-RV 5d/20d/60d, vol expansion ratio, downside semi-vol, market vol)

Strict chronological validation (ZERO time travel, ZERO hindsight bias):
  - Protocol A (Frozen 3Y Train): Train ONLY on 2016-01-01 .. 2018-12-31 (3 years),
    freeze all model weights, and evaluate strictly Out-of-Sample across all 8 future
    years 2019-01-01 .. 2026-12-29 (includes 2020 COVID, 2022 -33% bear market, 2025 Apr crash).
  - Protocol B (Rolling 3Y Walk-Forward): Every year Y in 2019..2026, retrain strictly
    on trailing 3 years [Y-3, Y-1] and predict year Y strictly out-of-sample.
  - All idle cash earns REAL historical FRED `DGS3MO` T-bill yield; zero shorting.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.optimize import minimize

from microstructure.signals.stress_test_10y import (
    DATABENTO_FCF_10,
    INDEX_POOL,
    JAN2016_GIANTS_16,
    SECTOR_ETF_POOL,
    fetch_10y_daily_ohlcv,
    fetch_fred_tbill_daily,
)

FEATURE_COLS = [
    # 1. Long-Term Trend
    "mom_252_21_z",
    "dist_ema200_z",
    "slope_120_t",
    "mkt_dist_ema200_z",
    # 2. Short-Term Trend / Pullback
    "ret_5d_z",
    "ret_10d_z",
    "ret_20d_z",
    "dist_ema20_z",
    # 3. Volatility Regime
    "log_vol_5d",
    "log_vol_20d",
    "log_vol_60d",
    "vol_ratio_5_60",
    "downside_vol_ratio",
    "mkt_log_vol_20d",
]


def _rolling_slope_tstat(log_px: np.ndarray, window: int = 120) -> np.ndarray:
    """Fast vectorized OLS trend t-statistic over trailing `window` days."""
    n = len(log_px)
    out = np.full(n, np.nan, dtype=float)
    x = np.arange(window, dtype=float)
    x = x - x.mean()
    sxx = float(np.sum(x * x))
    for i in range(window - 1, n):
        y = log_px[i - window + 1 : i + 1]
        if not np.all(np.isfinite(y)):
            continue
        yc = y - y.mean()
        beta = float(np.dot(x, yc) / sxx)
        resid = yc - beta * x
        s2 = float(np.dot(resid, resid) / (window - 2))
        se = np.sqrt(max(s2 / sxx, 1e-18))
        out[i] = np.clip(beta / se, -15.0, 15.0)
    return out


def build_feature_table(ohlcv: pd.DataFrame, horizon: int = 10) -> pd.DataFrame:
    """Build strictly t-1 lagged features AND forward H-day targets (zero look-ahead)."""
    # Compute market-level regime features from QQQ/SPY (strictly shifted by 1 day!)
    spy = ohlcv[ohlcv["symbol"] == "SPY"].sort_values("trade_date").reset_index(drop=True)
    spy_c = spy["close"].to_numpy(dtype=float)
    spy_r = pd.Series(spy_c).pct_change()
    spy_v20 = spy_r.rolling(20, min_periods=10).std(ddof=1).clip(0.004, 0.08)
    spy_v60 = spy_r.rolling(60, min_periods=20).std(ddof=1).clip(0.005, 0.08)
    spy_ema200 = pd.Series(spy_c).ewm(span=200, adjust=False, min_periods=60).mean()
    mkt_df = pd.DataFrame(
        {
            "trade_date": spy["trade_date"],
            "mkt_dist_ema200_z": (((spy["close"] / spy_ema200) - 1.0) / (spy_v60 * np.sqrt(60.0))).shift(1),
            "mkt_log_vol_20d": np.log(spy_v20).shift(1),
            "mkt_above_ema200": (spy["close"] > spy_ema200).shift(1).astype(float),
        }
    )

    frames = []
    for sym, grp in ohlcv.groupby("symbol", sort=False):
        g = grp.sort_values("trade_date").reset_index(drop=True)
        op = g["open"].to_numpy(dtype=float)
        hi = g["high"].to_numpy(dtype=float)
        lo = g["low"].to_numpy(dtype=float)
        cl = g["close"].to_numpy(dtype=float)
        n = len(g)

        c_s = pd.Series(cl)
        r1 = c_s.pct_change()
        # Parkinson daily range vol
        pk = pd.Series(np.sqrt((np.log(hi / np.maximum(lo, 1e-9)) ** 2) / (4.0 * np.log(2.0)))).clip(0.003, 0.15)
        v5 = pk.rolling(5, min_periods=3).mean().clip(0.004, 0.10)
        v20 = (0.5 * pk.rolling(20, min_periods=10).mean() + 0.5 * r1.rolling(20, min_periods=10).std(ddof=1)).clip(0.005, 0.10)
        v60 = r1.rolling(60, min_periods=20).std(ddof=1).clip(0.005, 0.10)

        # Downside semi-volatility ratio over trailing 20d
        neg_r2 = np.where(r1.fillna(0.0) < 0, r1.fillna(0.0) ** 2, 0.0)
        down_v20 = pd.Series(np.sqrt(pd.Series(neg_r2).rolling(20, min_periods=10).mean())).clip(0.002, 0.10)
        down_ratio = (down_v20 / v20).clip(0.2, 2.0)

        ema20 = c_s.ewm(span=20, adjust=False, min_periods=10).mean()
        ema200 = c_s.ewm(span=200, adjust=False, min_periods=60).mean()
        slope120 = pd.Series(_rolling_slope_tstat(np.log(np.maximum(cl, 1e-9)), window=120))

        # Strictly SHIFT ALL FEATURES BY 1 DAY so row `t` knows ONLY info at close of `t-1`!
        g["mom_252_21_z"] = ((c_s.shift(21) / c_s.shift(252) - 1.0) / (v60 * np.sqrt(231.0))).shift(1).clip(-4, 4)
        g["dist_ema200_z"] = ((c_s / ema200 - 1.0) / (v60 * np.sqrt(60.0))).shift(1).clip(-4, 4)
        g["slope_120_t"] = (slope120 / 5.0).shift(1).clip(-3, 3)

        g["ret_5d_z"] = ((c_s / c_s.shift(5) - 1.0) / (v20 * np.sqrt(5.0))).shift(1).clip(-4, 4)
        g["ret_10d_z"] = ((c_s / c_s.shift(10) - 1.0) / (v20 * np.sqrt(10.0))).shift(1).clip(-4, 4)
        g["ret_20d_z"] = ((c_s / c_s.shift(20) - 1.0) / (v20 * np.sqrt(20.0))).shift(1).clip(-4, 4)
        g["dist_ema20_z"] = ((c_s / ema20 - 1.0) / (v20 * np.sqrt(10.0))).shift(1).clip(-4, 4)

        g["log_vol_5d"] = np.log(v5).shift(1)
        g["log_vol_20d"] = np.log(v20).shift(1)
        g["log_vol_60d"] = np.log(v60).shift(1)
        g["vol_ratio_5_60"] = (v5 / v60).shift(1).clip(0.3, 3.0)
        g["downside_vol_ratio"] = down_ratio.shift(1)

        g["prev_close"] = c_s.shift(1)
        g["sigma_20d_lag1"] = v20.shift(1)
        g["above_ema200_lag1"] = (c_s > ema200).shift(1).astype(float)

        # Forward H-day targets (used ONLY during training on strictly past training dates!)
        # From close of t-1 to close of t+H-1, plus forward H-day min-low & max-high drawdowns/runups
        fwd_ret = np.full(n, np.nan)
        fwd_rv = np.full(n, np.nan)
        fwd_min_log = np.full(n, np.nan)
        fwd_max_log = np.full(n, np.nan)
        r1_arr = r1.to_numpy(dtype=float)
        for i in range(1, n - horizon):
            base_px = cl[i - 1]
            if base_px <= 0:
                continue
            fwd_ret[i] = np.log(cl[i + horizon - 1] / base_px)
            w_r = r1_arr[i : i + horizon]
            fwd_rv[i] = np.log(max(float(np.sqrt(np.mean(w_r ** 2))) * np.sqrt(horizon), 0.005))
            fwd_min_log[i] = np.log(np.min(lo[i : i + horizon]) / base_px)
            fwd_max_log[i] = np.log(np.max(hi[i : i + horizon]) / base_px)

        g["target_fwd_ret"] = fwd_ret
        g["target_fwd_log_vol"] = fwd_rv
        g["target_fwd_min_log"] = fwd_min_log
        g["target_fwd_max_log"] = fwd_max_log
        g["ret_1d"] = r1.fillna(0.0)
        frames.append(g)

    df = pd.concat(frames, ignore_index=True)
    df = df.merge(mkt_df, on="trade_date", how="left")
    return df


class RidgePredictor:
    """Standardized L2-regularized linear predictor (fast, interpretable, zero overfitting)."""

    def __init__(self, alpha: float = 500.0) -> None:
        self.alpha = alpha
        self.mean_: np.ndarray | None = None
        self.std_: np.ndarray | None = None
        self.coef_: np.ndarray | None = None
        self.intercept_: float = 0.0

    def fit(self, X: np.ndarray, y: np.ndarray) -> "RidgePredictor":
        self.mean_ = X.mean(axis=0)
        self.std_ = np.where(X.std(axis=0) > 1e-8, X.std(axis=0), 1.0)
        Xs = (X - self.mean_) / self.std_
        yc = y - y.mean()
        self.intercept_ = float(y.mean())
        p = Xs.shape[1]
        A = Xs.T @ Xs + self.alpha * np.eye(p)
        b = Xs.T @ yc
        self.coef_ = np.linalg.solve(A, b)
        return self

    def predict(self, X: np.ndarray) -> np.ndarray:
        Xs = (X - self.mean_) / self.std_
        return self.intercept_ + Xs @ self.coef_


class QuantilePredictor:
    """Regularized smooth pinball-loss quantile regression for Lower/Upper price bounds."""

    def __init__(self, q: float, l2: float = 0.05) -> None:
        self.q = q
        self.l2 = l2
        self.mean_: np.ndarray | None = None
        self.std_: np.ndarray | None = None
        self.w_: np.ndarray | None = None
        self.b_: float = 0.0

    def fit(self, X: np.ndarray, y: np.ndarray) -> "QuantilePredictor":
        self.mean_ = X.mean(axis=0)
        self.std_ = np.where(X.std(axis=0) > 1e-8, X.std(axis=0), 1.0)
        Xs = (X - self.mean_) / self.std_
        p = Xs.shape[1]
        init = np.zeros(p + 1)
        init[0] = float(np.quantile(y, self.q))
        eps = 1e-3

        def loss_and_grad(params: np.ndarray) -> tuple[float, np.ndarray]:
            b = params[0]
            w = params[1:]
            pred = b + Xs @ w
            u = y - pred
            # Smooth Huberized pinball loss for fast, stable L-BFGS convergence
            abs_u = np.sqrt(u * u + eps * eps)
            pinball = 0.5 * abs_u + (self.q - 0.5) * u
            loss = float(np.mean(pinball) + 0.5 * self.l2 * np.dot(w, w))
            d_u = 0.5 * (u / abs_u) + (self.q - 0.5)
            grad_b = -float(np.mean(d_u))
            grad_w = -(Xs.T @ d_u) / len(y) + self.l2 * w
            return loss, np.concatenate([[grad_b], grad_w])

        res = minimize(loss_and_grad, init, jac=True, method="L-BFGS-B", options={"maxiter": 200})
        self.b_ = float(res.x[0])
        self.w_ = res.x[1:]
        return self

    def predict(self, X: np.ndarray) -> np.ndarray:
        Xs = (X - self.mean_) / self.std_
        return self.b_ + Xs @ self.w_


def fit_and_predict_oos(
    df: pd.DataFrame,
    symbols: tuple[str, ...],
    horizon: int,
    protocol: str = "frozen_3y",  # "frozen_3y" (train 2016-2018 -> test 2019-2026) or "rolling_3y"
) -> tuple[pd.DataFrame, dict]:
    """Train strictly on past 3-year windows and generate strictly OOS predictions for 2019-2026."""
    sub = df[df["symbol"].isin(symbols)].dropna(subset=FEATURE_COLS + ["prev_close"]).copy()

    # Purge last `horizon` trading days from every training end boundary so target NEVER leaks into OOS!
    pred_frames = []
    coef_summary: dict = {}

    if protocol == "frozen_3y":
        splits = [("2016-01-01", "2018-12-10", "2019-01-01", "2026-12-29")]
    elif protocol == "rolling_3y":
        splits = [
            (f"{y-3}-01-01", f"{y-1}-12-10", f"{y}-01-01", f"{y}-12-31")
            for y in range(2019, 2027)
        ]
    else:
        raise ValueError(protocol)

    for tr_s, tr_e, te_s, te_e in splits:
        tr = sub[
            (sub["trade_date"] >= tr_s) & (sub["trade_date"] <= tr_e)
        ].dropna(subset=["target_fwd_ret", "target_fwd_log_vol", "target_fwd_min_log", "target_fwd_max_log"])
        te = sub[(sub["trade_date"] >= te_s) & (sub["trade_date"] <= te_e)].copy()
        if tr.empty or te.empty:
            continue

        X_tr = tr[FEATURE_COLS].to_numpy(dtype=float)
        X_te = te[FEATURE_COLS].to_numpy(dtype=float)

        # 1. Expected H-day return model (heavy L2 ridge so noisy return signals don't overfit)
        m_ret = RidgePredictor(alpha=2000.0).fit(X_tr, tr["target_fwd_ret"].to_numpy(dtype=float))
        # 2. Expected H-day volatility model (HAR-RV + trend)
        m_vol = RidgePredictor(alpha=200.0).fit(X_tr, tr["target_fwd_log_vol"].to_numpy(dtype=float))
        # 3. Direct Quantile Lower Bound (35th pct of H-day min low) & Upper Bound (65th pct of H-day max high)
        m_q_lo = QuantilePredictor(q=0.35, l2=0.05).fit(X_tr, tr["target_fwd_min_log"].to_numpy(dtype=float))
        m_q_hi = QuantilePredictor(q=0.65, l2=0.05).fit(X_tr, tr["target_fwd_max_log"].to_numpy(dtype=float))

        te["pred_mu_h"] = m_ret.predict(X_te)
        te["pred_vol_h"] = np.exp(np.clip(m_vol.predict(X_te), np.log(0.01), np.log(0.45)))
        te["pred_lo_log"] = np.clip(m_q_lo.predict(X_te), -0.35, -0.005)
        te["pred_hi_log"] = np.clip(m_q_hi.predict(X_te), 0.005, 0.35)
        pred_frames.append(te)

        if not coef_summary:
            coef_summary = {
                "ret_coefs": {c: round(float(v), 5) for c, v in zip(FEATURE_COLS, m_ret.coef_)},
                "vol_coefs": {c: round(float(v), 4) for c, v in zip(FEATURE_COLS, m_vol.coef_)},
            }

    oos = pd.concat(pred_frames, ignore_index=True)

    # Audit strict OOS forecast quality (IC & R2 & envelope coverage!)
    v_oos = oos.dropna(subset=["target_fwd_ret", "target_fwd_log_vol", "target_fwd_min_log", "target_fwd_max_log"])
    ic_ret = float(v_oos["pred_mu_h"].corr(v_oos["target_fwd_ret"]))
    ic_vol = float(np.log(v_oos["pred_vol_h"]).corr(v_oos["target_fwd_log_vol"]))
    r2_vol = 1.0 - float(np.mean((np.log(v_oos["pred_vol_h"]) - v_oos["target_fwd_log_vol"]) ** 2)) / float(
        np.var(v_oos["target_fwd_log_vol"])
    )
    hit_lo = float((v_oos["target_fwd_min_log"] < v_oos["pred_lo_log"]).mean())
    hit_hi = float((v_oos["target_fwd_max_log"] > v_oos["pred_hi_log"]).mean())

    diag = {
        "protocol": protocol,
        "oos_rows": len(oos),
        "oos_ic_ret": round(ic_ret, 4),
        "oos_ic_vol": round(ic_vol, 4),
        "oos_r2_vol": round(r2_vol, 4),
        "oos_hit_lower_rate": round(hit_lo, 3),
        "oos_hit_upper_rate": round(hit_hi, 3),
        **coef_summary,
    }
    return oos, diag


def simulate_trend_vol_maker_oos(
    oos: pd.DataFrame,
    symbols: tuple[str, ...],
    horizon: int,
    tbill_annual: pd.Series,
    qqq_ret: pd.Series,
    mode: str = "quantile_maker",  # "quantile_maker", "drift_shifted_maker", "trend_vol_continuous"
    require_pos_drift: bool = True,
    max_pos_weight: float = 0.20,
) -> dict:
    """Evaluate strictly OOS 2019-2026 trading performance (zero shorting, real FRED T-bill)."""
    all_dates = pd.Index(sorted(oos["trade_date"].unique()))
    d_to_i = {d: i for i, d in enumerate(all_dates)}
    n_days = len(all_dates)
    rf_d = tbill_annual.reindex(all_dates).ffill().fillna(0.02) / 252.0
    qqq_a = qqq_ret.reindex(all_dates).fillna(0.0)

    slot_w = min(1.0 / max(len(symbols), 1), max_pos_weight)
    daily_gross = np.zeros(n_days, dtype=np.float64)
    daily_cost = np.zeros(n_days, dtype=np.float64)
    daily_inv = np.zeros(n_days, dtype=np.float64)
    trade_log = []

    if mode == "trend_vol_continuous":
        # Benchmark within model family: Long-only continuous vol-managed trend sizing
        # Weight_i = slot_w * clip(pred_mu_h / pred_vol_h^2, 0, 1.5), band-rebalanced to save costs
        prev_w: dict[str, float] = {s: 0.0 for s in symbols}
        by_date = {d: g for d, g in oos.groupby("trade_date")}
        for di, d in enumerate(all_dates):
            g = by_date.get(d)
            if g is None:
                continue
            rf_h = float(rf_d.iloc[di]) * horizon
            raw_w = {}
            for _, r in g.iterrows():
                sym = str(r["symbol"])
                ex_mu = float(r["pred_mu_h"]) - rf_h
                vh = max(float(r["pred_vol_h"]), 0.02)
                # Vol-managed signal: positive predicted excess drift / variance, scaled by trend
                if ex_mu <= 0.0:
                    target = 0.0
                else:
                    # Target ~15% annualized portfolio vol per active slot
                    ann_vol = vh * np.sqrt(252.0 / horizon)
                    vol_scale = min(1.25, 0.22 / max(ann_vol, 0.12))
                    conf = min(1.0, (ex_mu / vh) / 0.25)
                    target = slot_w * vol_scale * conf
                raw_w[sym] = target
            # Cap total gross weight at 1.0 (zero leverage, zero shorting)
            tot_w = sum(raw_w.values())
            if tot_w > 1.0:
                raw_w = {k: v / tot_w for k, v in raw_w.items()}
            # Band rebalance (only trade when weight changes > 2%)
            ret_map = dict(zip(g["symbol"], g["ret_1d"]))
            for sym in symbols:
                tw = raw_w.get(sym, 0.0)
                pw = prev_w.get(sym, 0.0)
                if abs(tw - pw) > 0.02:
                    daily_cost[di] += abs(tw - pw) * (2.5 / 10_000.0)
                    pw = tw
                prev_w[sym] = pw
                daily_inv[di] += pw
                daily_gross[di] += pw * float(ret_map.get(sym, 0.0))
    else:
        for sym, grp in ohlcv_groups(oos, symbols):
            op = grp["open"].to_numpy(dtype=float)
            hi = grp["high"].to_numpy(dtype=float)
            lo = grp["low"].to_numpy(dtype=float)
            cl = grp["close"].to_numpy(dtype=float)
            pc = grp["prev_close"].to_numpy(dtype=float)
            dates = grp["trade_date"].to_numpy()
            pmu = grp["pred_mu_h"].to_numpy(dtype=float)
            pvol = grp["pred_vol_h"].to_numpy(dtype=float)
            plo = grp["pred_lo_log"].to_numpy(dtype=float)
            phi = grp["pred_hi_log"].to_numpy(dtype=float)
            ab200 = grp["above_ema200_lag1"].to_numpy(dtype=float)

            in_pos = False
            entry_px = 0.0
            sell_limit = 0.0
            hold_days = 0
            pos_w = slot_w

            for k in range(len(dates)):
                d = str(dates[k])
                di = d_to_i[d]
                rf_h = float(rf_d.iloc[di]) * horizon

                if in_pos:
                    hold_days += 1
                    daily_inv[di] += pos_w
                    prev_c = cl[k - 1]
                    if hi[k] > sell_limit:
                        exit_px = max(op[k], sell_limit)
                        exited, exit_cost = True, 0.5
                    elif hold_days >= horizon:
                        exit_px = cl[k]
                        exited, exit_cost = True, 2.5
                    else:
                        exited = False
                        daily_gross[di] += pos_w * (cl[k] / prev_c - 1.0)
                    if exited:
                        daily_gross[di] += pos_w * (exit_px / prev_c - 1.0)
                        daily_cost[di] += pos_w * (exit_cost / 10_000.0)
                        trade_log.append((exit_px / entry_px - 1.0) * 10_000.0 - (0.5 + exit_cost))
                        in_pos = False
                    continue

                # Entry check: trend+vol model decides WHETHER & WHERE to place passive Maker limit buy
                if require_pos_drift and (pmu[k] <= rf_h * 0.5):
                    continue

                if mode == "quantile_maker":
                    # Direct trained quantile envelope (LongTrend + ShortTrend + Vol shifted!)
                    buy_limit = pc[k] * np.exp(plo[k])
                    target_sell = pc[k] * np.exp(phi[k])
                elif mode == "drift_shifted_maker":
                    # Predicted drift shifts BOTH lower buy limit and upper sell limit!
                    # Uptrend (pmu > 0) shifts buy UP (don't miss bull rally!) & sell higher
                    # Downtrend shifts buy WAY DOWN (don't catch falling knives!)
                    buy_limit = pc[k] * np.exp(pmu[k] - 0.85 * pvol[k])
                    target_sell = pc[k] * np.exp(pmu[k] + 0.85 * pvol[k])
                elif mode == "trend_asymmetric_maker":
                    # Hybrid: In uptrend (>EMA200), shallow buy (-0.45*vol) + wide upside (+1.1*vol);
                    # In downtrend (<EMA200), demand deep panic (-1.3*vol) + quick take-profit (+0.5*vol)
                    if ab200[k] > 0.5:
                        buy_limit = pc[k] * np.exp(max(0.0, pmu[k]) - 0.45 * pvol[k])
                        target_sell = pc[k] * np.exp(max(0.0, pmu[k]) + 1.10 * pvol[k])
                    else:
                        buy_limit = pc[k] * np.exp(min(0.0, pmu[k]) - 1.35 * pvol[k])
                        target_sell = pc[k] * np.exp(0.50 * pvol[k])
                else:
                    raise ValueError(mode)

                if lo[k] < buy_limit:
                    entry_px = min(op[k], buy_limit)
                    # Vol-managed sizing using predicted forward vol
                    ann_v = pvol[k] * np.sqrt(252.0 / horizon)
                    pos_w = slot_w * min(1.25, 0.25 / max(ann_v, 0.12))
                    daily_inv[di] += pos_w
                    daily_cost[di] += pos_w * (0.5 / 10_000.0)
                    daily_gross[di] += pos_w * (cl[k] / entry_px - 1.0)
                    sell_limit = max(target_sell, entry_px * 1.005)
                    hold_days = 0
                    in_pos = True

    net_r = pd.Series(daily_gross - daily_cost, index=all_dates)
    inv_s = pd.Series(daily_inv, index=all_dates)
    tot_r = net_r + (1.0 - inv_s).clip(lower=0.0) * rf_d
    ex_r = tot_r - rf_d

    return {
        "oos_8y": _summarize(ex_r, tot_r, inv_s, qqq_a, rf_d, trade_log),
        "bear_2022": _summarize_slice(ex_r, tot_r, inv_s, qqq_a, rf_d, "2022-01-01", "2022-12-31"),
        "oos_24_26": _summarize_slice(ex_r, tot_r, inv_s, qqq_a, rf_d, "2024-01-01", "2026-12-29"),
    }


def ohlcv_groups(oos: pd.DataFrame, symbols: tuple[str, ...]):
    for sym, grp in oos[oos["symbol"].isin(symbols)].groupby("symbol", sort=False):
        yield sym, grp.sort_values("trade_date").reset_index(drop=True)


def _summarize_slice(ex_r, tot_r, inv_s, qqq, rf_d, s, e) -> dict:
    m = (ex_r.index >= s) & (ex_r.index <= e)
    return _summarize(ex_r[m], tot_r[m], inv_s[m], qqq[m], rf_d[m], [])


def _summarize(ex_r, tot_r, inv_s, qqq, rf_d, trades) -> dict:
    yrs = max(len(tot_r) / 252.0, 1e-6)
    eq = (1.0 + tot_r).cumprod()
    cagr = (eq.iloc[-1] ** (1.0 / yrs) - 1.0) * 100.0
    cum = (eq.iloc[-1] - 1.0) * 100.0
    mdd = ((eq / eq.cummax()) - 1.0).min() * 100.0
    sh = (ex_r.mean() / ex_r.std(ddof=1)) * np.sqrt(252.0) if ex_r.std(ddof=1) > 1e-12 else 0.0
    qx = qqq - rf_d
    y, x = ex_r.to_numpy(), qx.to_numpy()
    beta = float(np.cov(y, x, ddof=1)[0, 1] / np.var(x, ddof=1)) if np.var(x, ddof=1) > 1e-14 else 0.0
    a_d = float(np.mean(y) - beta * np.mean(x))
    res = y - (a_d + beta * x)
    s2 = float(np.sum(res ** 2) / max(len(y) - 2, 1))
    xm = float(np.mean(x))
    se = np.sqrt(s2 * (1.0 / len(y) + xm ** 2 / max(np.sum((x - xm) ** 2), 1e-14)))
    t_a = a_d / se if se > 1e-12 else 0.0
    return {
        "sh": round(sh, 2),
        "cagr": round(cagr, 2),
        "cum": round(cum, 1),
        "mdd": round(mdd, 1),
        "inv": round(float(inv_s.mean()) * 100.0, 1),
        "beta": round(beta, 2),
        "alpha": round(a_d * 252.0 * 100.0, 2),
        "t_a": round(t_a, 2),
        "win": round(float(np.mean(np.array(trades) > 0)) * 100.0, 1) if trades else 0.0,
        "n": len(trades),
    }


def main() -> None:
    all_syms = tuple(sorted(set(INDEX_POOL) | set(JAN2016_GIANTS_16) | set(DATABENTO_FCF_10) | set(SECTOR_ETF_POOL)))
    ohlcv = fetch_10y_daily_ohlcv(all_syms)
    tbill = fetch_fred_tbill_daily()
    q_df = ohlcv[ohlcv["symbol"] == "QQQ"].sort_values("trade_date")
    qqq_ret = q_df.set_index("trade_date")["close"].pct_change().fillna(0.0)
    spy_df = ohlcv[ohlcv["symbol"] == "SPY"].sort_values("trade_date")
    spy_ret = spy_df.set_index("trade_date")["close"].pct_change().fillna(0.0)

    for H in (5, 10, 15):
        print(f"\n==================== HORIZON H = {H} TRADING DAYS ====================")
        feat_df = build_feature_table(ohlcv, horizon=H)

        for pool_name, syms, max_w in [
            ("Jan2016_Giants(16)", JAN2016_GIANTS_16, 0.125),
            ("QQQ/SPY", INDEX_POOL, 0.50),
            ("Databento_FCF(10)", DATABENTO_FCF_10, 0.20),
        ]:
            for proto in ("frozen_3y", "rolling_3y"):
                oos, diag = fit_and_predict_oos(feat_df, syms, horizon=H, protocol=proto)
                if proto == "frozen_3y" and pool_name == "Jan2016_Giants(16)":
                    print(
                        f"  [OOS 2019-2026 Forecast Audit | {pool_name} | {proto}]: "
                        f"Vol R2={diag['oos_r2_vol']:.3f} (IC={diag['oos_ic_vol']:.3f}) | "
                        f"Return IC={diag['oos_ic_ret']:+.4f} | "
                        f"HitLo={diag['oos_hit_lower_rate']*100:.1f}% HitHi={diag['oos_hit_upper_rate']*100:.1f}%"
                    )
                for mode, req_drift, lbl in [
                    ("quantile_maker", True, "M1_QuantileEnvelope"),
                    ("drift_shifted_maker", True, "M2_DriftVolMaker"),
                    ("trend_asymmetric_maker", False, "M3_TrendAsymMaker"),
                    ("trend_vol_continuous", False, "M4_TrendVolContinuous"),
                ]:
                    res = simulate_trend_vol_maker_oos(
                        oos, syms, H, tbill, qqq_ret, mode=mode, require_pos_drift=req_drift, max_pos_weight=max_w
                    )
                    o8, b22, o24 = res["oos_8y"], res["bear_2022"], res["oos_24_26"]
                    print(
                        f"  {pool_name:18s} | {proto:10s} | {lbl:21s} | "
                        f"8Y_Sh={o8['sh']:5.2f} | 24-26={o24['sh']:5.2f} | CAGR={o8['cagr']:5.2f}% | "
                        f"MaxDD={o8['mdd']:5.1f}% | 2022={b22['cum']:+5.1f}% | Inv={o8['inv']:4.1f}% | "
                        f"Beta={o8['beta']:4.2f} | Alpha={o8['alpha']:+5.2f}% (t={o8['t_a']:+4.2f})"
                    )

    # Print exact 8-year OOS (2019-2026) benchmarks
    oos_dates = pd.Index(q_df[q_df["trade_date"] >= "2019-01-01"]["trade_date"])
    rf_d = tbill.reindex(oos_dates).ffill().fillna(0.02) / 252.0
    print("\n=== STRICT 8-YEAR OOS BENCHMARKS (2019-01-01 .. 2026-12-29) ===")
    for bname, bret in [("100% QQQ Buy&Hold", qqq_ret), ("100% SPY Buy&Hold", spy_ret)]:
        br = bret.reindex(oos_dates).fillna(0.0)
        ex = br - rf_d
        o8 = _summarize(ex, br, pd.Series(1.0, index=oos_dates), qqq_ret.reindex(oos_dates).fillna(0.0), rf_d, [])
        b22 = _summarize_slice(ex, br, pd.Series(1.0, index=oos_dates), qqq_ret.reindex(oos_dates).fillna(0.0), rf_d, "2022-01-01", "2022-12-31")
        o24 = _summarize_slice(ex, br, pd.Series(1.0, index=oos_dates), qqq_ret.reindex(oos_dates).fillna(0.0), rf_d, "2024-01-01", "2026-12-29")
        print(
            f"  {bname:55s} | 8Y_Sh={o8['sh']:5.2f} | 24-26={o24['sh']:5.2f} | CAGR={o8['cagr']:5.2f}% | "
            f"MaxDD={o8['mdd']:5.1f}% | 2022={b22['cum']:+5.1f}% | Inv=100.0% | Beta={o8['beta']:4.2f}"
        )


if __name__ == "__main__":
    main()
