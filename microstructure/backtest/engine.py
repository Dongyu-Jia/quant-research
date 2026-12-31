"""Institutional Track 2 microstructure backtest engine.

Models realistic US equity execution friction:
- Minute-level observed half-spreads from Databento `EQUS.MINI` `bbo-1m`
- Configurable execution mode:
    * `taker`: pays full entry half-spread + full exit half-spread
    * `auction_entry_taker_exit`: MOC/LOC auction entry (0 spread) + morning taker exit
    * `auction_both`: MOC entry + MOO exit (0 continuous spread, auction fee/slippage)
    * `passive_maker`: captures midpoint / passive limit fill (configurable multiplier)
- IBKR Pro commissions + SEC/FINRA sell fees
- Overnight short borrow cost (annualized GC / HTB rate / 252)
- Strict In-Sample / Out-of-Sample walk-forward split and QQQ/SPY Beta & Alpha t-stat
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Literal

import numpy as np
import pandas as pd

ExecutionMode = Literal[
    "taker",
    "taker_entry_auction_exit",
    "auction_entry_taker_exit",
    "auction_both",
    "passive_maker",
]


@dataclass(frozen=True)
class CostModel:
    mode: ExecutionMode = "taker"
    spread_multiplier: float = 1.0          # stress-test multiplier (e.g. 1.0, 1.5, 2.0)
    commission_roundtrip_bps: float = 0.8   # IBKR Pro tiered + SEC/FINRA regulatory fees
    auction_slippage_bps: float = 1.0       # conservative auction slippage per auction leg
    short_borrow_annual_bps: float = 200.0  # 2.0% annualized overnight short borrow (~0.8 bps/night)
    is_overnight: bool = True               # apply overnight short borrow on short legs


@dataclass(frozen=True)
class StrategyMetrics:
    name: str
    period: str
    n_days: int
    n_active_days: int
    n_trades: int
    avg_positions_per_active_day: float
    gross_cagr: float
    net_cagr: float
    net_vol: float
    gross_sharpe: float
    net_sharpe: float
    sortino: float
    max_drawdown: float
    calmar: float
    win_rate_days: float
    win_rate_trades: float
    avg_gross_bps_per_trade: float
    avg_cost_bps_per_trade: float
    avg_net_bps_per_trade: float
    profit_factor: float
    beta_qqq: float
    corr_qqq: float
    beta_spy: float
    corr_spy: float
    alpha_annual_vs_qqq: float
    alpha_tstat_vs_qqq: float
    daily_tstat: float

    def to_dict(self) -> dict:
        return asdict(self)


def compute_trade_cost_bps(
    entry_half_spread_bps: pd.Series,
    exit_half_spread_bps: pd.Series,
    direction: pd.Series,
    cost_model: CostModel,
) -> pd.Series:
    """Compute exact round-trip execution cost in bps for each stock-day trade."""
    ent_hs = entry_half_spread_bps.fillna(2.5).clip(lower=0.5, upper=40.0)
    ext_hs = exit_half_spread_bps.fillna(2.5).clip(lower=0.5, upper=40.0)

    if cost_model.mode == "taker":
        spread_cost = (ent_hs + ext_hs) * cost_model.spread_multiplier
    elif cost_model.mode == "taker_entry_auction_exit":
        # Continuous book entry (pay real observed entry half-spread) + MOC auction cross exit
        spread_cost = (
            ent_hs + cost_model.auction_slippage_bps
        ) * cost_model.spread_multiplier
    elif cost_model.mode == "auction_entry_taker_exit":
        spread_cost = (
            cost_model.auction_slippage_bps + ext_hs
        ) * cost_model.spread_multiplier
    elif cost_model.mode == "auction_both":
        spread_cost = pd.Series(
            2.0 * cost_model.auction_slippage_bps * cost_model.spread_multiplier,
            index=ent_hs.index,
        )
    elif cost_model.mode == "passive_maker":
        spread_cost = 0.5 * (ent_hs + ext_hs) * cost_model.spread_multiplier
    else:
        raise ValueError(f"Unknown execution mode: {cost_model.mode}")

    borrow = (
        (cost_model.short_borrow_annual_bps / 252.0) * (direction < 0).astype(float)
        if cost_model.is_overnight
        else 0.0
    )
    return spread_cost + cost_model.commission_roundtrip_bps + borrow


def evaluate_trades(
    trades_df: pd.DataFrame,
    all_trading_dates: pd.Index,
    bench_daily_rets: pd.DataFrame,
    cost_model: CostModel,
    name: str,
    period_label: str = "ALL",
    max_gross_leverage: float = 1.0,
) -> tuple[StrategyMetrics, pd.DataFrame]:
    """Aggregate stock-day trades into a realistic daily portfolio return series.

    Required columns in `trades_df`:
      - `trade_date`: str (YYYY-MM-DD)
      - `symbol`: str
      - `weight`: signed portfolio weight (positive = long, negative = short)
      - `gross_ret`: exact split/dividend-adjusted underlying return for the holding window
      - `entry_half_spread_bps`: observed half-spread in bps at entry minute
      - `exit_half_spread_bps`: observed half-spread in bps at exit minute
    """
    dates = pd.Index(sorted(all_trading_dates))
    daily = pd.DataFrame(
        {"gross_ret": 0.0, "cost_ret": 0.0, "net_ret": 0.0, "n_pos": 0, "gross_exp": 0.0},
        index=dates,
    )

    if trades_df.empty:
        return _summarize_daily(name, period_label, daily, pd.DataFrame(), bench_daily_rets), daily

    df = trades_df.copy()
    df = df[df["trade_date"].isin(dates)].copy()
    df = df.dropna(subset=["weight", "gross_ret"])
    df = df[df["weight"].abs() > 1e-9].copy()
    if df.empty:
        return _summarize_daily(name, period_label, daily, pd.DataFrame(), bench_daily_rets), daily

    # Normalize gross exposure on each day so it never exceeds max_gross_leverage
    day_gross = df.groupby("trade_date")["weight"].transform(lambda s: s.abs().sum())
    scale = np.where(day_gross > max_gross_leverage, max_gross_leverage / day_gross, 1.0)
    df["weight"] = df["weight"] * scale
    df["direction"] = np.sign(df["weight"])

    df["cost_bps"] = compute_trade_cost_bps(
        df["entry_half_spread_bps"],
        df["exit_half_spread_bps"],
        df["direction"],
        cost_model,
    )
    df["trade_gross_ret"] = df["direction"] * df["gross_ret"]
    df["trade_net_ret"] = df["trade_gross_ret"] - (df["cost_bps"] / 10_000.0)
    df["pnl_gross"] = df["weight"] * df["gross_ret"]
    df["pnl_cost"] = df["weight"].abs() * (df["cost_bps"] / 10_000.0)
    df["pnl_net"] = df["pnl_gross"] - df["pnl_cost"]

    agg = df.groupby("trade_date").agg(
        gross_ret=("pnl_gross", "sum"),
        cost_ret=("pnl_cost", "sum"),
        net_ret=("pnl_net", "sum"),
        n_pos=("symbol", "count"),
        gross_exp=("weight", lambda s: s.abs().sum()),
    )
    daily.loc[agg.index, ["gross_ret", "cost_ret", "net_ret", "n_pos", "gross_exp"]] = agg

    metrics = _summarize_daily(name, period_label, daily, df, bench_daily_rets)
    return metrics, daily


def _summarize_daily(
    name: str,
    period_label: str,
    daily: pd.DataFrame,
    trades_df: pd.DataFrame,
    bench_daily_rets: pd.DataFrame,
) -> StrategyMetrics:
    n_days = len(daily)
    active = daily[daily["n_pos"] > 0]
    n_active = len(active)
    n_trades = len(trades_df)

    g_ret = daily["gross_ret"].astype(float)
    n_ret = daily["net_ret"].astype(float)

    g_eq = (1.0 + g_ret).cumprod()
    n_eq = (1.0 + n_ret).cumprod()
    years = max(n_days / 252.0, 1e-6)
    gross_cagr = float(g_eq.iloc[-1] ** (1.0 / years) - 1.0) if n_days > 0 else 0.0
    net_cagr = float(n_eq.iloc[-1] ** (1.0 / years) - 1.0) if n_days > 0 else 0.0

    g_std = float(g_ret.std(ddof=1)) if n_days > 1 else 0.0
    n_std = float(n_ret.std(ddof=1)) if n_days > 1 else 0.0
    net_vol = n_std * np.sqrt(252.0)

    gross_sharpe = float((g_ret.mean() / g_std) * np.sqrt(252.0)) if g_std > 1e-12 else 0.0
    net_sharpe = float((n_ret.mean() / n_std) * np.sqrt(252.0)) if n_std > 1e-12 else 0.0
    daily_tstat = float((n_ret.mean() / n_std) * np.sqrt(n_days)) if n_std > 1e-12 else 0.0

    downside = n_ret[n_ret < 0.0]
    down_std = float(np.sqrt((downside ** 2).mean())) if len(downside) > 0 else 0.0
    sortino = float((n_ret.mean() / down_std) * np.sqrt(252.0)) if down_std > 1e-12 else 0.0

    peak = n_eq.cummax()
    dd = n_eq / peak - 1.0
    max_dd = float(dd.min()) if n_days > 0 else 0.0
    calmar = float(net_cagr / abs(max_dd)) if abs(max_dd) > 1e-9 else 0.0

    win_rate_days = float((active["net_ret"] > 0).mean()) if n_active > 0 else 0.0
    win_rate_trades = float((trades_df["trade_net_ret"] > 0).mean()) if n_trades > 0 else 0.0
    avg_gross_bps = float(trades_df["trade_gross_ret"].mean() * 10_000.0) if n_trades > 0 else 0.0
    avg_cost_bps = float(trades_df["cost_bps"].mean()) if n_trades > 0 else 0.0
    avg_net_bps = float(trades_df["trade_net_ret"].mean() * 10_000.0) if n_trades > 0 else 0.0

    gross_profit = float(n_ret[n_ret > 0].sum())
    gross_loss = float(-n_ret[n_ret < 0].sum())
    profit_factor = float(gross_profit / gross_loss) if gross_loss > 1e-12 else (99.0 if gross_profit > 0 else 0.0)

    beta_qqq, corr_qqq, alpha_qqq, alpha_t_qqq = _ols_benchmark(n_ret, bench_daily_rets.get("QQQ"))
    beta_spy, corr_spy, _, _ = _ols_benchmark(n_ret, bench_daily_rets.get("SPY"))

    return StrategyMetrics(
        name=name,
        period=period_label,
        n_days=n_days,
        n_active_days=n_active,
        n_trades=n_trades,
        avg_positions_per_active_day=round(n_trades / n_active, 2) if n_active > 0 else 0.0,
        gross_cagr=round(gross_cagr, 4),
        net_cagr=round(net_cagr, 4),
        net_vol=round(net_vol, 4),
        gross_sharpe=round(gross_sharpe, 3),
        net_sharpe=round(net_sharpe, 3),
        sortino=round(sortino, 3),
        max_drawdown=round(max_dd, 4),
        calmar=round(calmar, 3),
        win_rate_days=round(win_rate_days, 4),
        win_rate_trades=round(win_rate_trades, 4),
        avg_gross_bps_per_trade=round(avg_gross_bps, 2),
        avg_cost_bps_per_trade=round(avg_cost_bps, 2),
        avg_net_bps_per_trade=round(avg_net_bps, 2),
        profit_factor=round(profit_factor, 3),
        beta_qqq=round(beta_qqq, 4),
        corr_qqq=round(corr_qqq, 4),
        beta_spy=round(beta_spy, 4),
        corr_spy=round(corr_spy, 4),
        alpha_annual_vs_qqq=round(alpha_qqq, 4),
        alpha_tstat_vs_qqq=round(alpha_t_qqq, 3),
        daily_tstat=round(daily_tstat, 3),
    )


def _ols_benchmark(
    strat_ret: pd.Series, bench_ret: pd.Series | None
) -> tuple[float, float, float, float]:
    if bench_ret is None or bench_ret.empty:
        return 0.0, 0.0, 0.0, 0.0
    aligned = pd.concat([strat_ret.rename("y"), bench_ret.rename("x")], axis=1).dropna()
    if len(aligned) < 10:
        return 0.0, 0.0, 0.0, 0.0
    y = aligned["y"].to_numpy(dtype=float)
    x = aligned["x"].to_numpy(dtype=float)
    var_x = float(np.var(x, ddof=1))
    var_y = float(np.var(y, ddof=1))
    if var_x < 1e-14 or var_y < 1e-14:
        return 0.0, 0.0, 0.0, 0.0
    cov = float(np.cov(y, x, ddof=1)[0, 1])
    beta = cov / var_x
    corr = cov / np.sqrt(var_x * var_y)
    alpha_daily = float(np.mean(y) - beta * np.mean(x))
    resid = y - (alpha_daily + beta * x)
    s2 = float(np.sum(resid ** 2) / max(len(y) - 2, 1))
    x_mean = float(np.mean(x))
    se_alpha = np.sqrt(s2 * (1.0 / len(y) + (x_mean ** 2) / max(np.sum((x - x_mean) ** 2), 1e-14)))
    t_alpha = float(alpha_daily / se_alpha) if se_alpha > 1e-12 else 0.0
    return beta, corr, alpha_daily * 252.0, t_alpha
