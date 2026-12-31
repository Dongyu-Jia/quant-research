"""Strategy 5: Matched Bull+Bear Leveraged ETF Volatility-Drag Structural Arbitrage.

Physics (Ito's Lemma):
  A +Lx ETF and -Lx ETF on the same underlying both suffer continuous daily
  rebalancing variance drag:
      r(+L) ≈ +L*r - 0.5*L*(L-1)*sigma^2*dt - fee
      r(-L) ≈ -L*r - 0.5*L*(L+1)*sigma^2*dt - fee
  Shorting equal dollar notional of BOTH legs (`-0.5` Bull, `-0.5` Bear) cancels
  first-order directional delta (`+L*r - L*r = 0`) and harvests:
      r_pair ≈ +0.5 * L^2 * sigma^2 * dt + ETF_fees - Short_Borrow_Cost

Risk controls modeled realistically:
  - Daily close-to-close exact split & dividend adjusted returns from Databento SIP.
  - Real `bbo-1m` spread + IBKR Pro commission paid whenever delta drift triggers
    a rebalance (band rebalancing keeps turnover low!).
  - Explicit tiered IBKR Pro short borrow fee stress tests (3%, 10%, 20% annualized).
  - Real negative-gamma drawdown risk captured authentically on strong single-day trends.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd


@dataclass(frozen=True)
class MatchedPair:
    name: str
    bull: str
    bear: str
    leverage: float
    category: str             # "index" or "single_stock"
    est_borrow_annual: float  # realistic IBKR Pro annualized borrow rate (e.g. 0.03 = 3%)


MATCHED_VOL_PAIRS: tuple[MatchedPair, ...] = (
    MatchedPair("QQQ_3x", "TQQQ", "SQQQ", 3.0, "index", 0.03),
    MatchedPair("SMH_3x", "SOXL", "SOXS", 3.0, "index", 0.04),
    MatchedPair("SPY_3x", "UPRO", "SPXU", 3.0, "index", 0.03),
    MatchedPair("NVDA_2x", "NVDL", "NVD", 2.0, "single_stock", 0.12),
    MatchedPair("TSLA_2x", "TSLL", "TSLQ", 2.0, "single_stock", 0.12),
    MatchedPair("MSTR_2x", "MSTU", "MSTZ", 2.0, "single_stock", 0.25),
)


def backtest_vol_decay_pair(
    panel: pd.DataFrame,
    pair: MatchedPair,
    rebalance_drift_band: float = 0.05,  # rebalance back to 50/50 whenever |w_bull - w_bear| > band
    borrow_multiplier: float = 1.0,      # stress-test multiplier (e.g., 1.0, 2.0)
    commission_bps: float = 0.8,
) -> pd.DataFrame:
    """Simulate a 100% gross (-50% Bull, -50% Bear) delta-neutral short pair with real costs."""
    fb = panel[panel["symbol"] == pair.bull].set_index("trade_date").sort_index()
    fs = panel[panel["symbol"] == pair.bear].set_index("trade_date").sort_index()
    dates = fb.index.intersection(fs.index).sort_values()
    if len(dates) < 30:
        return pd.DataFrame()

    rb = fb.loc[dates, "ret_cc"].fillna(0.0).to_numpy(dtype=float)
    rs = fs.loc[dates, "ret_cc"].fillna(0.0).to_numpy(dtype=float)
    hs_b = fb.loc[dates, "hs_1558_bps"].fillna(4.0).clip(0.5, 40.0).to_numpy(dtype=float)
    hs_s = fs.loc[dates, "hs_1558_bps"].fillna(4.0).clip(0.5, 40.0).to_numpy(dtype=float)

    # Track notional short exposures (start at 0.50 Bull short, 0.50 Bear short -> 1.00 gross short)
    short_b = 0.50
    short_s = 0.50
    daily_borrow = (pair.est_borrow_annual * borrow_multiplier) / 252.0

    rows: list[dict] = []
    for i, d in enumerate(dates):
        # Today's mark-to-market PnL from holding yesterday's short weights through today's close
        gross_ret = -short_b * rb[i] - short_s * rs[i]
        borrow_cost = (short_b + short_s) * daily_borrow

        # Update drifted short notional weights after today's move (normalize against 1 + gross_ret)
        eq_step = max(1.0 + gross_ret, 0.1)
        new_b = short_b * (1.0 + rb[i]) / eq_step
        new_s = short_s * (1.0 + rs[i]) / eq_step

        # Check delta drift & gross leverage band at close
        rebal_cost = 0.0
        turnover = 0.0
        if (
            abs(new_b - new_s) > rebalance_drift_band
            or abs((new_b + new_s) - 1.0) > 2.0 * rebalance_drift_band
        ):
            tb = abs(0.50 - new_b)
            ts = abs(0.50 - new_s)
            turnover = tb + ts
            rebal_cost = (
                tb * (hs_b[i] + commission_bps) / 10_000.0
                + ts * (hs_s[i] + commission_bps) / 10_000.0
            )
            short_b, short_s = 0.50, 0.50
        else:
            short_b, short_s = new_b, new_s

        tot_cost = borrow_cost + rebal_cost
        rows.append(
            {
                "trade_date": d,
                "pair": pair.name,
                "gross_ret": gross_ret,
                "borrow_cost": borrow_cost,
                "rebal_cost": rebal_cost,
                "cost_ret": tot_cost,
                "net_ret": gross_ret - tot_cost,
                "turnover": turnover,
            }
        )
    return pd.DataFrame(rows).set_index("trade_date")
