"""Persistent Strategy Manager for Track 1 Wealth Management.

Ensures Tabs 1 -> 5 always operate on ONE unified active StrategyConfig,
while allowing the user to save, clone, switch, rename, and delete multiple strategies.
"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any

from wealth_management.config import CACHE_DIR

STRATEGIES_PATH = CACHE_DIR / "strategies.json"

DEFAULT_TICKERS = [
    "QQQ", "QLD", "GLD", "XLG",
    "SCHD", "EPD", "MO", "MPLX", "MAIN", "ARCC", "CSWC", "QQQI",
    "SGOV", "TLT",
]


def _default_strategies() -> list[dict[str, Any]]:
    now = int(time.time())
    return [
        {
            "id": "strat_unified_core",
            "name": "默认策略 · 全链路一致 (纯 B 满仓均衡)",
            "description": "1→5 严格同源策略（纯 B 公式反推 + 去噪协方差 + 满仓无杠杆），第 4 页最优目标与第 5 页最新目标完全一致。",
            "updated_at": now,
            "config": {
                "tickers": DEFAULT_TICKERS,
                "lookback_years": 5,
                "vol_model": "blend_conservative",
                "cov_model": "weighted_blend_lw",
                "w_short": 0.35,
                "w_long": 0.55,
                "w_crisis": 0.10,
                "source_weights": {
                    "ols_trend": 0.0,
                    "reverse_implied": 1.0,
                    "fcf_valuation": 0.0,
                    "analyst_consensus": 0.0,
                    "llm_news": 0.0,
                    "subjective": 0.0,
                },
                "aggregation_mode": "weighted_avg",
                "prior_mode": "risk_parity",
                "risk_aversion": 2.5,
                "deduct_sbc": True,
                "valuation_metric": "blend",
                "use_live_42_snapshot": False,
                "subjective_targets": {},
                "solver_mode": "unlevered",
                "unlevered_gamma": 2.0,
                "max_weight": 0.35,
                "max_single_stock_weight": 0.15,
                "max_sector_weight": 0.45,
                "min_assets": 5,
                "min_sectors": 4,
                "min_active_weight": 0.02,
                "allow_cash": False,
                "allow_short": False,
                "max_leverage": 2.0,
                "bt_years": 10,
                "rebalance_freq": "Q",
                "cost_bps": 5.0,
                "band_threshold": 0.04,
                "enable_crash_guard": False,
                "crash_guard_vol_cap": 0.20,
            },
        },
        {
            "id": "strat_unified_41_42",
            "name": "因果双源策略 · B(50%) + C(50%)",
            "description": "1→5 严格同源双引擎（B 公式反推 50% + C 基本面历史分位估值 50%），第 4 页与第 5 页目标 100% 精确对齐。",
            "updated_at": now,
            "config": {
                "tickers": DEFAULT_TICKERS,
                "lookback_years": 5,
                "vol_model": "blend_conservative",
                "cov_model": "weighted_blend_lw",
                "w_short": 0.35,
                "w_long": 0.55,
                "w_crisis": 0.10,
                "source_weights": {
                    "ols_trend": 0.0,
                    "reverse_implied": 0.50,
                    "fcf_valuation": 0.50,
                    "analyst_consensus": 0.0,
                    "llm_news": 0.0,
                    "subjective": 0.0,
                },
                "aggregation_mode": "weighted_avg",
                "prior_mode": "risk_parity",
                "risk_aversion": 2.5,
                "deduct_sbc": True,
                "valuation_metric": "blend",
                "use_live_42_snapshot": False,
                "subjective_targets": {},
                "solver_mode": "unlevered",
                "unlevered_gamma": 2.0,
                "max_weight": 0.35,
                "max_single_stock_weight": 0.15,
                "max_sector_weight": 0.45,
                "min_assets": 5,
                "min_sectors": 4,
                "min_active_weight": 0.02,
                "allow_cash": False,
                "allow_short": False,
                "max_leverage": 2.0,
                "bt_years": 10,
                "rebalance_freq": "Q",
                "cost_bps": 5.0,
                "band_threshold": 0.04,
                "enable_crash_guard": False,
                "crash_guard_vol_cap": 0.20,
            },
        },
        {
            "id": "strat_five_source_live",
            "name": "六源实时观点策略 (含 C快照/机构/LLM)",
            "description": "今日实盘叠加 C 实时快照 + D 华尔街目标价 + E LLM + F 主观观点；历史回测自动仅按 A/B/C 因果源滚动防穿越。",
            "updated_at": now,
            "config": {
                "tickers": DEFAULT_TICKERS,
                "lookback_years": 5,
                "vol_model": "blend_conservative",
                "cov_model": "weighted_blend_lw",
                "w_short": 0.35,
                "w_long": 0.55,
                "w_crisis": 0.10,
                "source_weights": {
                    "ols_trend": 0.0,
                    "reverse_implied": 0.30,
                    "fcf_valuation": 0.25,
                    "analyst_consensus": 0.20,
                    "llm_news": 0.15,
                    "subjective": 0.10,
                },
                "aggregation_mode": "weighted_avg",
                "prior_mode": "risk_parity",
                "risk_aversion": 2.5,
                "deduct_sbc": True,
                "valuation_metric": "blend",
                "use_live_42_snapshot": True,
                "subjective_targets": {},
                "solver_mode": "unlevered",
                "unlevered_gamma": 2.0,
                "max_weight": 0.35,
                "max_single_stock_weight": 0.15,
                "max_sector_weight": 0.45,
                "min_assets": 5,
                "min_sectors": 4,
                "min_active_weight": 0.02,
                "allow_cash": False,
                "allow_short": False,
                "max_leverage": 2.0,
                "bt_years": 10,
                "rebalance_freq": "Q",
                "cost_bps": 5.0,
                "band_threshold": 0.04,
                "enable_crash_guard": False,
                "crash_guard_vol_cap": 0.20,
            },
        },
    ]


def _slugify(name: str) -> str:
    clean = re.sub(r"[^a-zA-Z0-9]+", "_", name.strip().lower()).strip("_")
    return f"strat_{clean[:24] or 'custom'}_{int(time.time()) % 100000}"


def load_strategies(path: Path | None = None) -> dict[str, Any]:
    target = path or STRATEGIES_PATH
    if target.exists():
        try:
            data = json.loads(target.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("strategies"):
                return data
        except Exception:
            pass
    defaults = _default_strategies()
    payload = {"active_id": defaults[0]["id"], "strategies": defaults}
    save_strategies_payload(payload, path=target)
    return payload


def save_strategies_payload(payload: dict[str, Any], path: Path | None = None) -> None:
    target = path or STRATEGIES_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def upsert_strategy(
    name: str,
    config: dict[str, Any],
    strategy_id: str | None = None,
    description: str = "",
    path: Path | None = None,
) -> dict[str, Any]:
    data = load_strategies(path)
    items: list[dict[str, Any]] = list(data["strategies"])
    now = int(time.time())

    if strategy_id:
        for item in items:
            if item["id"] == strategy_id:
                item["name"] = name.strip() or item["name"]
                if description:
                    item["description"] = description.strip()
                item["config"] = config
                item["updated_at"] = now
                data["active_id"] = strategy_id
                save_strategies_payload(data, path)
                return {"strategy": item, "store": data}

    new_id = strategy_id or _slugify(name)
    new_item = {
        "id": new_id,
        "name": name.strip() or "自定义策略",
        "description": description.strip() or "用户自定义 1→5 统一财富管理策略",
        "updated_at": now,
        "config": config,
    }
    items.append(new_item)
    data["strategies"] = items
    data["active_id"] = new_id
    save_strategies_payload(data, path)
    return {"strategy": new_item, "store": data}


def set_active_strategy(strategy_id: str, path: Path | None = None) -> dict[str, Any]:
    data = load_strategies(path)
    if not any(s["id"] == strategy_id for s in data["strategies"]):
        raise KeyError(f"Strategy not found: {strategy_id}")
    data["active_id"] = strategy_id
    save_strategies_payload(data, path)
    return data


def delete_strategy(strategy_id: str, path: Path | None = None) -> dict[str, Any]:
    data = load_strategies(path)
    items = [s for s in data["strategies"] if s["id"] != strategy_id]
    if not items:
        raise ValueError("至少需要保留 1 个策略，无法全部删除。")
    data["strategies"] = items
    if data.get("active_id") == strategy_id:
        data["active_id"] = items[0]["id"]
    save_strategies_payload(data, path)
    return data
