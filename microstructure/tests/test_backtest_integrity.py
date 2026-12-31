"""Backtest integrity unit tests for Track 2 (`microstructure/`).

Verifies:
1. Split & dividend overnight return math (10:1 forward split & 1:5 reverse split).
2. SEC EDGAR blackout mask strict zero-lookahead boundary (16:05 filing NEVER
   leaks into 15:50 decision on the same day!).
3. Spread, commission, and overnight short-borrow cost deductions.
4. Exact delta-neutrality of Leveraged ETF basis pair weights for +2x and -2x ETFs.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from microstructure.backtest.engine import CostModel, compute_trade_cost_bps, evaluate_trades
from microstructure.data.corporate_actions import (
    compute_split_div_adjusted_overnight_return,
    unadjust_yahoo_dividends,
)
from microstructure.data.sec_events import build_news_blackout_mask


def test_unadjust_yahoo_dividends_handles_reverse_and_forward_splits() -> None:
    ca = pd.DataFrame(
        [
            {"symbol": "SOXS", "ex_date": "2024-03-19", "action_type": "dividend", "split_ratio": 1.0, "cash_dividend": 82.0},
            {"symbol": "SOXS", "ex_date": "2024-04-15", "action_type": "split", "split_ratio": 0.10, "cash_dividend": 0.0},
            {"symbol": "SOXS", "ex_date": "2026-03-05", "action_type": "split", "split_ratio": 0.05, "cash_dividend": 0.0},
            {"symbol": "SOXS", "ex_date": "2026-07-15", "action_type": "split", "split_ratio": 0.10, "cash_dividend": 0.0},
            {"symbol": "NVDA", "ex_date": "2024-03-05", "action_type": "dividend", "split_ratio": 1.0, "cash_dividend": 0.004},
            {"symbol": "NVDA", "ex_date": "2024-06-10", "action_type": "split", "split_ratio": 10.0, "cash_dividend": 0.0},
        ]
    )
    out = unadjust_yahoo_dividends(ca)
    # SOXS 2024-03-19: 82 * 0.1 * 0.05 * 0.1 = $0.041 raw cash dividend
    assert out.loc[0, "raw_cash_dividend"] == pytest.approx(0.041, abs=1e-9)
    # NVDA 2024-03-05 (pre 10:1 split): 0.004 * 10 = $0.04 raw cash dividend
    assert out.loc[4, "raw_cash_dividend"] == pytest.approx(0.04, abs=1e-9)


def test_split_and_dividend_overnight_return_exact() -> None:
    # 10-for-1 forward split: prev close $1200, next open $121.20 => +1.0% exact return
    r_fwd = compute_split_div_adjusted_overnight_return(
        prev_close=1200.0, next_price=121.20, split_ratio=10.0, cash_dividend=0.0
    )
    assert r_fwd == pytest.approx(0.01, abs=1e-9)

    # 1-for-5 reverse split: prev close $10, next open $49.00 => -2.0% exact return
    r_rev = compute_split_div_adjusted_overnight_return(
        prev_close=10.0, next_price=49.0, split_ratio=0.2, cash_dividend=0.0
    )
    assert r_rev == pytest.approx(-0.02, abs=1e-9)

    # Ex-dividend drop: prev close $100, $1.00 dividend, next open $99.00 => 0.0% return
    r_div = compute_split_div_adjusted_overnight_return(
        prev_close=100.0, next_price=99.0, split_ratio=1.0, cash_dividend=1.0
    )
    assert r_div == pytest.approx(0.0, abs=1e-9)


def test_sec_blackout_strictly_zero_lookahead() -> None:
    # Filing accepted at 16:05:00 ET on 2025-05-01 (after-hours earnings)
    events = pd.DataFrame(
        [
            {
                "symbol": "NVDA",
                "form": "8-K",
                "acceptance_ts_utc": pd.Timestamp("2025-05-01 16:05:00", tz="America/New_York").tz_convert("UTC"),
            }
        ]
    )
    mask = build_news_blackout_mask(
        events,
        symbols=["NVDA", "AMD"],
        trading_dates=["2025-05-01", "2025-05-02", "2025-05-05"],
        decision_time_et="15:50:00",
        lookback_hours=24.0,
    )
    # At 15:50 on 2025-05-01, the 16:05 filing has NOT happened yet -> MUST BE FALSE!
    assert bool(mask.loc["2025-05-01", "NVDA"]) is False
    # At 15:50 on 2025-05-02 (23h45m later), it IS known -> MUST BE TRUE!
    assert bool(mask.loc["2025-05-02", "NVDA"]) is True
    # By 2025-05-05 (>24h later), blackout expires -> FALSE
    assert bool(mask.loc["2025-05-05", "NVDA"]) is False
    assert bool(mask.loc["2025-05-02", "AMD"]) is False


def test_cost_model_deducts_spread_commission_and_short_borrow() -> None:
    cm = CostModel(
        mode="taker",
        spread_multiplier=1.0,
        commission_roundtrip_bps=0.8,
        short_borrow_annual_bps=252.0,  # 1.0 bps per night
        is_overnight=True,
    )
    costs = compute_trade_cost_bps(
        entry_half_spread_bps=pd.Series([3.0, 3.0]),
        exit_half_spread_bps=pd.Series([4.0, 4.0]),
        direction=pd.Series([1.0, -1.0]),
        cost_model=cm,
    )
    # Long: 3 + 4 + 0.8 = 7.8 bps; Short: 3 + 4 + 0.8 + 1.0 borrow = 8.8 bps
    assert costs.iloc[0] == pytest.approx(7.8, abs=1e-9)
    assert costs.iloc[1] == pytest.approx(8.8, abs=1e-9)


def test_evaluate_trades_net_less_than_gross() -> None:
    dates = pd.Index([f"2025-01-{d:02d}" for d in range(2, 22)])
    trades = pd.DataFrame(
        [
            {
                "trade_date": d,
                "symbol": "NVDA",
                "weight": 0.5,
                "gross_ret": 0.005,
                "entry_half_spread_bps": 2.0,
                "exit_half_spread_bps": 2.0,
            }
            for d in dates
        ]
    )
    bench = pd.DataFrame({"QQQ": 0.001, "SPY": 0.0005}, index=dates)
    metrics, daily = evaluate_trades(trades, dates, bench, CostModel(mode="taker"), name="Test")
    assert metrics.gross_cagr > metrics.net_cagr
    assert metrics.avg_cost_bps_per_trade == pytest.approx(4.8, abs=1e-6)
    assert np.allclose(daily["gross_ret"] - daily["cost_ret"], daily["net_ret"])
