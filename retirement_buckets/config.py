"""Isolated configuration for `retirement_buckets/`."""

from __future__ import annotations

import os
from pathlib import Path

RB_ROOT = Path(__file__).resolve().parent
DATA_DIR = RB_ROOT / "data"
CACHE_DIR = DATA_DIR / "cache"
CACHE_DIR.mkdir(parents=True, exist_ok=True)

RB_HOST = os.getenv("RB_HOST", "127.0.0.1")
RB_PORT = int(os.getenv("RB_PORT", "8503"))

TRADING_DAYS_PER_YEAR = 252
CACHE_TTL_SECONDS = 12 * 3600  # 12h local parquet cache

FRED_SERIES = {
    "MEHOINUSA646N": "美国家庭中位收入 (名义美元)",
    "MEPAINUSA646N": "美国个人中位收入 (名义美元)",
    "CUSR0000SEHA": "美国主居所房租 CPI (Rent)",
    "PCEPI": "美联储官方 PCE 通胀指数",
    "CPIAUCSL": "美国 CPI-U 综合通胀指数",
    "DGS3MO": "美国 3 个月国库券收益率",
}

ASSET_METADATA: dict[str, dict[str, str]] = {
    "QQQ": {
        "name": "Nasdaq-100 科技成长",
        "role": "growth",
        "proxy_note": "1999-03 起 100% 实盘数据",
    },
    "QLD": {
        "name": "2x 纳指杠杆 ETF (裸持有)",
        "role": "leveraged",
        "proxy_note": "2006-06 前用 2×QQQ - (DGS3MO+60bp) - 95bp ER 精确合成",
    },
    "QLD_SMA": {
        "name": "QLD + SMA200±1% 现金护盾",
        "role": "leveraged_shield",
        "proxy_note": "严格因果：破 200 日线切 SGOV 现金，站上恢复 2x 纳指",
    },
    "QLD_MACRO": {
        "name": "QLD + SMA200±1% 宏观防御盾",
        "role": "leveraged_shield",
        "proxy_note": "严格因果：破 200 日线切 GLD/TLT/XLE 中站上自身 200 日线者（否则 SGOV）",
    },
    "QQQ_SMA": {
        "name": "QQQ + SMA200±1% 现金护盾",
        "role": "growth_shield",
        "proxy_note": "严格因果：破 200 日线切 SGOV 现金，站上恢复 QQQ",
    },
    "QQQ_MACRO": {
        "name": "QQQ + SMA200±1% 宏观防御盾",
        "role": "growth_shield",
        "proxy_note": "严格因果：破 200 日线切 GLD/TLT/XLE 中站上自身 200 日线者（否则 SGOV）",
    },
    "QQQI": {
        "name": "NEOS 纳指高息备兑期权 ETF",
        "role": "income",
        "proxy_note": "2024-01 前用 Black-Scholes 月度 1.5% OTM 认购价差 (0.80×VXN 偏斜, -68bp ER) 合成",
    },
    "SPY": {
        "name": "S&P 500 美股大盘",
        "role": "growth",
        "proxy_note": "1998-01 起 100% 实盘数据",
    },
    "XLG": {
        "name": "标普 500 前 50 巨头 ETF",
        "role": "growth",
        "proxy_note": "2005-05 前用 OEF (标普100, Corr 0.987) + 2000-10 前 SPY-20bp 精确衔接",
    },
    "BRK-B": {
        "name": "伯克希尔·哈撒韦 (价值复利控股)",
        "role": "growth_value",
        "proxy_note": "1998-01 起 100% 实盘数据（跨行业保险+能源+铁路+美债巨额浮存金）",
    },
    "SCHD": {
        "name": "美股高股息质量红利 ETF",
        "role": "income",
        "proxy_note": "2011-10 前用 Vanguard Equity Income (VEIPX) 保守替代",
    },
    "GLD": {
        "name": "现货黄金 ETF",
        "role": "hedge",
        "proxy_note": "2004-11 前用 COMEX 黄金期货 (GC=F) + 2000年 LBMA 伦敦定盘价扣 40bp ER 合成",
    },
    "XLE": {
        "name": "美股石油与能源 ETF",
        "role": "inflation_hedge",
        "proxy_note": "1998-12 起 100% 实盘数据（石油/通胀核心对冲）",
    },
    "MLPX": {
        "name": "北美中游能源管道 ETF (1099无K-1)",
        "role": "income_real",
        "proxy_note": "2013-08 前用北美四大管道龙头 (EPD/ENB/TRP/WMB) 等权扣 100bp 费率精确合成 (Corr 0.92)",
    },
    "BDC_TOP": {
        "name": "5 大蓝筹 BDC 合成篮子 (市值前三 ∪ 内部管理前三 · 半等权半市值)",
        "role": "income_credit",
        "proxy_note": "市值前三 (ARCC/MAIN/OBDC) ∪ 内部管理前三 (MAIN/HTGC/CSWC) 共 5 家，按 50% 等权 + 50% 市值加权：ARCC 33% + MAIN 20% + OBDC 19% + HTGC 15% + CSWC 13%（2004-10 前 50% CSWC + 50% VWEHX，扣 15bp 调仓费）",
    },
    "XLP": {
        "name": "美股必需消费 ETF",
        "role": "defensive",
        "proxy_note": "1998-12 起 100% 实盘数据（低波动日常消费护城河）",
    },
    "XLU": {
        "name": "美股公用事业与电力 ETF",
        "role": "defensive_income",
        "proxy_note": "1998-12 起 100% 实盘数据（低波高息水电与AI算力电网底座）",
    },
    "TLT": {
        "name": "20 年+ 美国长期国债 ETF",
        "role": "deflation_hedge",
        "proxy_note": "2002-07 前用 Vanguard Long-Term Treasury (VUSTX) 精确替代",
    },
    "IEF": {
        "name": "7-10 年美国中期国债 ETF",
        "role": "bond",
        "proxy_note": "2002-07 前用 Vanguard Intermediate Treasury (VFITX) 精确替代",
    },
    "SGOV": {
        "name": "0-3 个月美国超短国库券 (现金)",
        "role": "cash",
        "proxy_note": "2020-06 前用 FRED 3M 国库券利率 (DGS3MO) 扣 9bp ER 精确合成",
    },
}

# Strict Economic Bucket Role Taxonomy:
# - Bucket 1 (Growth Compounding): pure capital-appreciation equity compounders (zero/low dividend).
# - Bucket 2 (Cashflow & Defense): high-dividend cash cows, real-asset inflation hedges, bonds & cash.
BUCKET1_GROWTH_TICKERS: set[str] = {
    "QQQ",
    "SPY",
    "XLG",
    "BRK-B",
    "QLD",
    "QQQ_MACRO",
    "QLD_MACRO",
    "QLD_SMA",
}
BUCKET2_INCOME_DEFENSE_TICKERS: set[str] = {
    "SCHD",
    "MLPX",
    "BDC_TOP",
    "QQQI",
    "GLD",
    "XLE",
    "XLP",
    "XLU",
    "SGOV",
    "IEF",
    "TLT",
}

# Union of Top-3 Overall Market Cap (ARCC/MAIN/OBDC) & Top-3 Internally Managed (MAIN/HTGC/CSWC) = 5 BDCs
# Weighted 50% Equal-Weight + 50% Market-Cap Weight (~48% internally managed / ~52% mega-cap leaders)
BDC_TOP_MCAP_WEIGHTS: dict[str, float] = {
    "ARCC": 0.33,   # Ares Capital (~$13.0B, IPO 2004-10) — 市值 #1 龙头，穿越 2008 危机
    "MAIN": 0.20,   # Main Street Capital (~$5.6B, IPO 2007-10) — 市值 #2 & 内部管理 #1，月度派息王者
    "OBDC": 0.19,   # Blue Owl Capital (~$5.0B, IPO 2019-07) — 市值 #3，大型私募直贷蓝筹
    "HTGC": 0.15,   # Hercules Capital (~$3.0B, IPO 2005-06) — 内部管理 #2，科技/生命科学创投债龙头
    "CSWC": 0.13,   # Capital Southwest (~$1.5B, IPO 1961) — 内部管理 #3，1999起全周期实盘数据
}

# Conservative structural annual cash distribution yields (used for Dividends-First cashflow waterfall).
# Note: Every dollar of cash dividend paid out is strictly deducted from that bucket's total-return NAV
# (100% wealth conservation, zero double-counting). SGOV uses exact time-varying monthly T-bill interest.
ASSET_DIVIDEND_YIELDS: dict[str, float] = {
    "QQQ": 0.006,
    "SPY": 0.016,
    "XLG": 0.011,
    "BRK-B": 0.000,
    "QLD": 0.000,
    "GLD": 0.000,
    "IEF": 0.028,
    "TLT": 0.033,
    "XLP": 0.025,
    "XLU": 0.032,
    "XLE": 0.028,
    "SCHD": 0.033,
    "MLPX": 0.055,
    "BDC_TOP": 0.085,
    "QQQI": 0.105,
    "SGOV": 0.025,
}

# Macro-Sector Classification & Long-Run Structural Real-Return Priors (for Anti-Overfitting Robust Covariance Optimizer)
ASSET_SECTOR_MAP: dict[str, tuple[str, str]] = {
    "QQQ": ("tech_growth", "科技成长"),
    "QLD": ("tech_growth", "科技成长"),
    "QQQI": ("tech_growth", "科技成长"),
    "XLG": ("quality_equity", "质量价值股"),
    "BRK-B": ("quality_equity", "质量价值股"),
    "SPY": ("quality_equity", "质量价值股"),
    "SCHD": ("dividend_equity", "红利防御股"),
    "XLP": ("dividend_equity", "红利防御股"),
    "XLU": ("utilities_infra", "公用事业电力"),
    "MLPX": ("energy_infra", "能源管道"),
    "XLE": ("energy_infra", "能源管道"),
    "BDC_TOP": ("private_credit", "蓝筹私募信贷"),
    "GLD": ("gold_hedge", "黄金避险"),
    "IEF": ("sovereign_rates", "美债与现金"),
    "TLT": ("sovereign_rates", "美债与现金"),
    "SGOV": ("sovereign_rates", "美债与现金"),
}

ASSET_REAL_RETURN_PRIORS: dict[str, float] = {
    "QQQ": 0.068,
    "XLG": 0.062,
    "SPY": 0.055,
    "BRK-B": 0.060,
    "QLD": 0.080,
    "SCHD": 0.052,
    "XLP": 0.042,
    "XLU": 0.044,
    "MLPX": 0.055,
    "XLE": 0.042,
    "BDC_TOP": 0.058,
    "QQQI": 0.038,
    "GLD": 0.028,
    "IEF": 0.015,
    "TLT": 0.018,
    "SGOV": 0.000,
}
