"""Track 2 microstructure universe definitions.

Contains:
1. Single-stock & index leveraged ETF -> underlying mappings with leverage factor `L`
   (used to estimate mechanical daily closing rebalancing flow: A * L(L-1) * r).
2. High-liquidity Nasdaq cross-sectional basket for market-neutral residual reversion
   and official Nasdaq NOII (`XNAS.ITCH` `imbalance`) closing auction research.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class LeveragedEtfSpec:
    etf: str
    underlying: str
    leverage: float  # e.g. +2.0, -2.0, +3.0, -3.0
    category: str    # "single_stock" or "index"

    @property
    def rebal_multiplier(self) -> float:
        """Mechanical EOD rebalancing multiplier L * (L - 1).

        Note: Both +2x (2*1 = +2) and -2x (-2*-3 = +6) rebalance in the SAME
        direction as the underlying's daily return!
        """
        return self.leverage * (self.leverage - 1.0)


LEVERAGED_ETF_SPECS: tuple[LeveragedEtfSpec, ...] = (
    # Single-stock leveraged ETFs (highest mechanical closing flow / ADV ratios)
    LeveragedEtfSpec("NVDL", "NVDA", 2.0, "single_stock"),
    LeveragedEtfSpec("NVDX", "NVDA", 2.0, "single_stock"),
    LeveragedEtfSpec("NVD", "NVDA", -2.0, "single_stock"),
    LeveragedEtfSpec("TSLL", "TSLA", 2.0, "single_stock"),
    LeveragedEtfSpec("TSLQ", "TSLA", -2.0, "single_stock"),
    LeveragedEtfSpec("MSTX", "MSTR", 2.0, "single_stock"),
    LeveragedEtfSpec("MSTU", "MSTR", 2.0, "single_stock"),
    LeveragedEtfSpec("MSTZ", "MSTR", -2.0, "single_stock"),
    LeveragedEtfSpec("CONL", "COIN", 2.0, "single_stock"),
    LeveragedEtfSpec("PTIR", "PLTR", 2.0, "single_stock"),
    LeveragedEtfSpec("PLTU", "PLTR", 2.0, "single_stock"),
    LeveragedEtfSpec("AMDL", "AMD", 2.0, "single_stock"),
    LeveragedEtfSpec("FBL", "META", 2.0, "single_stock"),
    LeveragedEtfSpec("GGLL", "GOOGL", 2.0, "single_stock"),
    LeveragedEtfSpec("AAPU", "AAPL", 2.0, "single_stock"),
    LeveragedEtfSpec("MSFU", "MSFT", 2.0, "single_stock"),
    LeveragedEtfSpec("AMZU", "AMZN", 2.0, "single_stock"),
    # Index leveraged ETFs
    LeveragedEtfSpec("TQQQ", "QQQ", 3.0, "index"),
    LeveragedEtfSpec("SQQQ", "QQQ", -3.0, "index"),
    LeveragedEtfSpec("QLD", "QQQ", 2.0, "index"),
    LeveragedEtfSpec("SOXL", "SMH", 3.0, "index"),
    LeveragedEtfSpec("SOXS", "SMH", -3.0, "index"),
    LeveragedEtfSpec("UPRO", "SPY", 3.0, "index"),
    LeveragedEtfSpec("SPXU", "SPY", -3.0, "index"),
)

# Liquid single stocks for cross-sectional intraday/EOD residual reversion & SEC 8-K tracking
LIQUID_STOCKS: tuple[str, ...] = (
    "NVDA", "TSLA", "MSTR", "COIN", "PLTR", "AMD", "META", "GOOGL", "AAPL", "MSFT",
    "AMZN", "AVGO", "NFLX", "MU", "MRVL", "ARM", "APP", "CRWD", "PANW", "SMCI",
    "HOOD", "INTC", "QCOM", "ADBE", "COST", "PYPL", "MELI",
)

BENCHMARK_ETFS: tuple[str, ...] = ("QQQ", "SPY", "SMH", "IWM")

ALL_TRACK2_SYMBOLS: tuple[str, ...] = tuple(
    sorted(
        set(s.etf for s in LEVERAGED_ETF_SPECS)
        | set(s.underlying for s in LEVERAGED_ETF_SPECS)
        | set(LIQUID_STOCKS)
        | set(BENCHMARK_ETFS)
    )
)

# 30 primary Nasdaq-listed symbols for official XNAS.ITCH NOII closing auction imbalances
NASDAQ_IMBALANCE_SYMBOLS: tuple[str, ...] = (
    "NVDA", "TSLA", "MSTR", "COIN", "PLTR", "AMD", "META", "GOOGL", "AAPL", "MSFT",
    "AMZN", "AVGO", "NFLX", "MU", "MRVL", "ARM", "APP", "CRWD", "PANW", "SMCI",
    "HOOD", "INTC", "QCOM", "ADBE", "COST", "PYPL", "QQQ", "TQQQ", "SQQQ", "NVDL",
)

# Single-stock underlyings with meaningful 2x leveraged ETF flow
SINGLE_STOCK_FLOW_UNDERLYINGS: tuple[str, ...] = (
    "NVDA", "TSLA", "MSTR", "COIN", "PLTR", "AMD", "META", "GOOGL", "AAPL", "MSFT", "AMZN"
)
