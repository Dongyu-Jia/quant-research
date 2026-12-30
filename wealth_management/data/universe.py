"""Module 1 & 1.5: Universe selector (rule-based + manual, <= 20 assets) & historical risk/return stats."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd

from wealth_management.config import MAX_UNIVERSE_SIZE, TRADING_DAYS_PER_YEAR
from wealth_management.data.fundamentals import fetch_snapshots_batch
from wealth_management.data.market_data import (
    compute_returns,
    fetch_price_matrix,
    get_current_risk_free_rate,
)

# Curated liquid US-compliant candidate pool (ETFs + blue-chip stocks) for rule-based filtering
CANDIDATE_CATALOG: list[dict[str, str]] = [
    # Broad Equity ETFs
    {"ticker": "SPY", "name": "SPDR S&P 500 ETF", "asset_type": "ETF", "asset_class": "US Equity"},
    {"ticker": "QQQ", "name": "Invesco Nasdaq-100 ETF", "asset_type": "ETF", "asset_class": "US Equity"},
    {"ticker": "IWM", "name": "iShares Russell 2000 ETF", "asset_type": "ETF", "asset_class": "US Equity"},
    {"ticker": "EFA", "name": "iShares MSCI EAFE Intl ETF", "asset_type": "ETF", "asset_class": "Intl Equity"},
    {"ticker": "EEM", "name": "iShares MSCI Emerging Markets ETF", "asset_type": "ETF", "asset_class": "Intl Equity"},
    # Smart-Beta Factor ETFs
    {"ticker": "QUAL", "name": "iShares MSCI USA Quality Factor ETF", "asset_type": "ETF", "asset_class": "Factor ETF"},
    {"ticker": "VLUE", "name": "iShares MSCI USA Value Factor ETF", "asset_type": "ETF", "asset_class": "Factor ETF"},
    {"ticker": "USMV", "name": "iShares MSCI USA Min Vol ETF", "asset_type": "ETF", "asset_class": "Factor ETF"},
    {"ticker": "MTUM", "name": "iShares MSCI USA Momentum ETF", "asset_type": "ETF", "asset_class": "Factor ETF"},
    {"ticker": "SCHD", "name": "Schwab US Dividend Equity ETF", "asset_type": "ETF", "asset_class": "Factor ETF"},
    # Fixed Income ETFs
    {"ticker": "TLT", "name": "iShares 20+ Year Treasury Bond ETF", "asset_type": "ETF", "asset_class": "Fixed Income"},
    {"ticker": "IEF", "name": "iShares 7-10 Year Treasury Bond ETF", "asset_type": "ETF", "asset_class": "Fixed Income"},
    {"ticker": "SHY", "name": "iShares 1-3 Year Treasury Bond ETF", "asset_type": "ETF", "asset_class": "Fixed Income"},
    {"ticker": "TIP", "name": "iShares TIPS Bond ETF", "asset_type": "ETF", "asset_class": "Fixed Income"},
    {"ticker": "LQD", "name": "iShares IG Corporate Bond ETF", "asset_type": "ETF", "asset_class": "Fixed Income"},
    {"ticker": "SGOV", "name": "iShares 0-3 Month Treasury Bond ETF", "asset_type": "ETF", "asset_class": "Fixed Income"},
    # Commodities & Real Assets ETFs
    {"ticker": "GLD", "name": "SPDR Gold Shares", "asset_type": "ETF", "asset_class": "Commodity & Gold"},
    {"ticker": "SLV", "name": "iShares Silver Trust", "asset_type": "ETF", "asset_class": "Commodity & Gold"},
    {"ticker": "DBC", "name": "Invesco DB Commodity Index ETF", "asset_type": "ETF", "asset_class": "Commodity & Gold"},
    {"ticker": "VNQ", "name": "Vanguard Real Estate ETF", "asset_type": "ETF", "asset_class": "Commodity & Gold"},
    # Core High-Cashflow US Stocks
    {"ticker": "AAPL", "name": "Apple Inc.", "asset_type": "STOCK", "asset_class": "Tech"},
    {"ticker": "MSFT", "name": "Microsoft Corp.", "asset_type": "STOCK", "asset_class": "Tech"},
    {"ticker": "GOOGL", "name": "Alphabet Inc.", "asset_type": "STOCK", "asset_class": "Tech"},
    {"ticker": "AMZN", "name": "Amazon.com Inc.", "asset_type": "STOCK", "asset_class": "Tech"},
    {"ticker": "NVDA", "name": "NVIDIA Corp.", "asset_type": "STOCK", "asset_class": "Tech"},
    {"ticker": "META", "name": "Meta Platforms Inc.", "asset_type": "STOCK", "asset_class": "Tech"},
    {"ticker": "AVGO", "name": "Broadcom Inc.", "asset_type": "STOCK", "asset_class": "Tech"},
    {"ticker": "BRK-B", "name": "Berkshire Hathaway Inc.", "asset_type": "STOCK", "asset_class": "Finance & Consumer"},
    {"ticker": "JPM", "name": "JPMorgan Chase & Co.", "asset_type": "STOCK", "asset_class": "Finance & Consumer"},
    {"ticker": "V", "name": "Visa Inc.", "asset_type": "STOCK", "asset_class": "Finance & Consumer"},
    {"ticker": "COST", "name": "Costco Wholesale Corp.", "asset_type": "STOCK", "asset_class": "Finance & Consumer"},
    {"ticker": "PG", "name": "Procter & Gamble Co.", "asset_type": "STOCK", "asset_class": "Finance & Consumer"},
    {"ticker": "JNJ", "name": "Johnson & Johnson", "asset_type": "STOCK", "asset_class": "Healthcare"},
    {"ticker": "LLY", "name": "Eli Lilly and Co.", "asset_type": "STOCK", "asset_class": "Healthcare"},
    {"ticker": "UNH", "name": "UnitedHealth Group", "asset_type": "STOCK", "asset_class": "Healthcare"},
    {"ticker": "XOM", "name": "Exxon Mobil Corp.", "asset_type": "STOCK", "asset_class": "Energy & Industrial"},
]

PRESET_UNIVERSES: dict[str, dict[str, Any]] = {
    "core_hybrid": {
        "name": "全天候 ETF + 核心优质个股 (推荐)",
        "description": "股/债/金/商大类底仓 + 现金流龙头个股，完整覆盖 4.1–4.5 全部预期收益源",
        "tickers": ["SPY", "QQQ", "TLT", "IEF", "GLD", "DBC", "QUAL", "AAPL", "MSFT", "NVDA"],
    },
    "all_weather_etf": {
        "name": "经典全天候风险平价 ETF (8 标的)",
        "description": "覆盖经济增长、衰退、通胀、通缩四象限的纯高流动性 ETF 组合",
        "tickers": ["SPY", "QQQ", "EFA", "TLT", "IEF", "TIP", "GLD", "DBC"],
    },
    "quality_fcf_stocks": {
        "name": "美股高自由现金流龙头 (10 标的)",
        "description": "适合深度体验 FCF 估值、华尔街投行共识与 LLM 新闻估值预测",
        "tickers": ["AAPL", "MSFT", "GOOGL", "META", "NVDA", "AMZN", "V", "COST", "JNJ", "XOM"],
    },
    "factor_smart_beta": {
        "name": "多因子 Smart Beta + 防御配置 (8 标的)",
        "description": "质量 / 价值 / 低波 / 动量 / 红利因子叠加长债与黄金",
        "tickers": ["QUAL", "VLUE", "USMV", "MTUM", "SCHD", "TLT", "GLD", "IEF"],
    },
}


@dataclass
class UniverseFilterRules:
    asset_type: str = "ALL"  # ALL | ETF | STOCK
    asset_classes: list[str] | None = None
    min_dollar_volume_m: float = 20.0
    min_history_years: float = 3.0
    max_annual_vol: float = 0.70
    require_positive_fcf: bool = False
    max_assets: int = 12


def filter_candidate_universe(rules: UniverseFilterRules) -> list[dict[str, Any]]:
    """
    Filter curated candidate catalog by rule criteria and enforce <= MAX_UNIVERSE_SIZE.
    """
    max_n = min(max(1, int(rules.max_assets)), MAX_UNIVERSE_SIZE)
    candidates = [
        c
        for c in CANDIDATE_CATALOG
        if (rules.asset_type == "ALL" or c["asset_type"] == rules.asset_type)
        and (not rules.asset_classes or c["asset_class"] in rules.asset_classes)
    ]
    if not candidates:
        return []

    tickers = [c["ticker"] for c in candidates]
    lookback_yrs = max(int(np.ceil(rules.min_history_years)) + 1, 5)
    prices = fetch_price_matrix(tickers, years=lookback_yrs)
    snaps = fetch_snapshots_batch(tickers)

    passed: list[dict[str, Any]] = []
    for item in candidates:
        sym = item["ticker"]
        if sym not in prices.columns:
            continue
        series = prices[sym].dropna()
        hist_years = len(series) / TRADING_DAYS_PER_YEAR
        if hist_years < rules.min_history_years:
            continue

        rets = series.pct_change().dropna()
        ann_vol = float(rets.std() * np.sqrt(TRADING_DAYS_PER_YEAR)) if len(rets) > 20 else 9.9
        if ann_vol > rules.max_annual_vol:
            continue

        snap = snaps.get(sym, {})
        dv_m = (snap.get("avg_dollar_volume") or 0.0) / 1e6
        if dv_m > 0 and dv_m < rules.min_dollar_volume_m:
            continue

        fcf = snap.get("free_cashflow")
        if rules.require_positive_fcf and not snap.get("is_etf", False):
            if fcf is None or fcf <= 0:
                continue

        passed.append(
            {
                "ticker": sym,
                "name": snap.get("name") or item["name"],
                "asset_type": item["asset_type"],
                "asset_class": item["asset_class"],
                "price": snap.get("price") or float(series.iloc[-1]),
                "history_years": round(hist_years, 2),
                "annual_vol": round(ann_vol, 4),
                "avg_dollar_volume_m": round(dv_m, 1),
                "free_cashflow": fcf,
            }
        )

    # Sort by liquidity (avg dollar volume desc) and cap to max_n
    passed.sort(key=lambda x: x["avg_dollar_volume_m"], reverse=True)
    return passed[:max_n]


def compute_universe_overview(
    tickers: list[str],
    lookback_years: int = 5,
) -> dict[str, Any]:
    """
    Module 1.5: Compute historical returns, volatility, Sharpe, MaxDD,
    cumulative equity curves, and sample covariance & correlation matrices.
    """
    clean_tickers = []
    seen = set()
    for t in tickers:
        s = t.strip().upper()
        if s and s not in seen:
            seen.add(s)
            clean_tickers.append(s)

    if len(clean_tickers) > MAX_UNIVERSE_SIZE:
        raise ValueError(f"标的池最多允许 {MAX_UNIVERSE_SIZE} 个标的，当前传入 {len(clean_tickers)} 个。")
    if len(clean_tickers) < 2:
        raise ValueError("请至少选择 2 个有效标的以计算协方差与组合优化。")

    prices = fetch_price_matrix(clean_tickers, years=lookback_years)
    # Keep tickers with valid data
    valid_tickers = [t for t in clean_tickers if t in prices.columns]
    prices = prices[valid_tickers]
    rets_all = compute_returns(prices)
    # Common aligned window for covariance matrix
    rets_aligned = rets_all.dropna(how="any")
    if len(rets_aligned) < 40:
        # Fallback: align on at least 60% non-null dates
        rets_aligned = rets_all.dropna(thresh=max(2, int(len(valid_tickers) * 0.7))).fillna(0.0)

    rf = get_current_risk_free_rate()
    snaps = fetch_snapshots_batch(valid_tickers)

    asset_stats: list[dict[str, Any]] = []
    catalog_map = {c["ticker"]: c for c in CANDIDATE_CATALOG}

    for sym in valid_tickers:
        s_price = prices[sym].dropna()
        s_ret = s_price.pct_change().dropna()
        n_days = len(s_ret)
        years_actual = max(n_days / TRADING_DAYS_PER_YEAR, 1e-6)
        total_ret = float(s_price.iloc[-1] / s_price.iloc[0] - 1.0)
        cagr = float((1.0 + total_ret) ** (1.0 / years_actual) - 1.0) if total_ret > -1.0 else -1.0
        ann_arith = float(s_ret.mean() * TRADING_DAYS_PER_YEAR)
        ann_vol = float(s_ret.std() * np.sqrt(TRADING_DAYS_PER_YEAR))
        sharpe = float((ann_arith - rf) / ann_vol) if ann_vol > 1e-9 else 0.0

        wealth = (1.0 + s_ret).cumprod()
        peak = wealth.cummax()
        dd = wealth / peak - 1.0
        max_dd = float(dd.min())

        snap = snaps.get(sym, {})
        cat = catalog_map.get(sym, {})
        asset_stats.append(
            {
                "ticker": sym,
                "name": cat.get("name") or snap.get("name") or sym,
                "asset_type": "ETF" if snap.get("is_etf") else cat.get("asset_type", "STOCK"),
                "asset_class": cat.get("asset_class") or snap.get("sector") or "Other",
                "price": round(float(snap.get("price") or s_price.iloc[-1]), 2),
                "history_years": round(years_actual, 2),
                "cagr": round(cagr, 5),
                "ann_arith_return": round(ann_arith, 5),
                "ann_vol": round(ann_vol, 5),
                "sharpe": round(sharpe, 3),
                "max_drawdown": round(max_dd, 5),
                "dividend_yield": round(float(snap.get("dividend_yield") or 0.0), 5),
                "market_cap_b": round((snap.get("market_cap") or snap.get("total_assets") or 0.0) / 1e9, 2),
                "avg_dollar_volume_m": round((snap.get("avg_dollar_volume") or 0.0) / 1e6, 1),
            }
        )

    # Sample annualized covariance & correlation on aligned returns
    sample_cov = rets_aligned.cov() * TRADING_DAYS_PER_YEAR
    sample_corr = rets_aligned.corr()

    # Normalized cumulative price series (base = 100) sampled down to ~260 points for smooth UI
    norm_prices = prices.loc[rets_aligned.index].ffill().bfill()
    norm_prices = (norm_prices / norm_prices.iloc[0]) * 100.0
    step = max(1, len(norm_prices) // 260)
    norm_sub = norm_prices.iloc[::step]
    if norm_sub.index[-1] != norm_prices.index[-1]:
        norm_sub = pd.concat([norm_sub, norm_prices.iloc[[-1]]])

    equity_curves = {
        "dates": [d.strftime("%Y-%m-%d") for d in norm_sub.index],
        "series": {
            sym: [round(float(v), 2) for v in norm_sub[sym].values]
            for sym in valid_tickers
        },
    }

    return {
        "tickers": valid_tickers,
        "lookback_years": lookback_years,
        "common_start": rets_aligned.index[0].strftime("%Y-%m-%d"),
        "common_end": rets_aligned.index[-1].strftime("%Y-%m-%d"),
        "n_obs": int(len(rets_aligned)),
        "risk_free_rate": round(rf, 5),
        "assets": asset_stats,
        "sample_covariance": {
            "tickers": valid_tickers,
            "matrix": np.round(sample_cov.loc[valid_tickers, valid_tickers].values, 6).tolist(),
        },
        "sample_correlation": {
            "tickers": valid_tickers,
            "matrix": np.round(sample_corr.loc[valid_tickers, valid_tickers].values, 4).tolist(),
        },
        "equity_curves": equity_curves,
    }
