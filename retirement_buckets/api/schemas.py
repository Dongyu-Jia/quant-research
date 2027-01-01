"""Pydantic request schemas for the Retirement Two-Bucket Planner API."""

from __future__ import annotations

from pydantic import BaseModel, Field


class PlanAnalyzeRequest(BaseModel):
    income_basis: str = "household"        # "household" | "personal" | "custom"
    income_multiplier: float = Field(default=2.0, ge=0.5, le=10.0)
    custom_annual_expense: float = Field(default=175_000.0, ge=10_000.0, le=5_000_000.0)
    inflation_mode: str = "max_rent_pce"   # "max_rent_pce" | "rent_only" | "pce_only" | "cpi_u"
    disaster_cut: float = Field(default=0.60, ge=0.00, le=1.00)
    min_real_principal: float = Field(default=1.00, ge=0.25, le=2.00)
    min_path_floor: float = Field(default=0.60, ge=0.00, le=0.95)
    min_div_coverage: float = Field(default=0.50, ge=0.00, le=0.95)
    cohort_scope: str = "all_2000_2017"    # "all_2000_2017" | "only_2000"
    baselines_only: bool = False


class CustomBucketRequest(PlanAnalyzeRequest):
    name: str = "我的自定义双桶方案"
    mode: str = "two_bucket"               # "two_bucket" | "annual_rebal"
    b1_init_share: float = Field(default=0.70, ge=0.20, le=1.00)
    refill_target_yrs: float = Field(default=5.0, ge=2.0, le=12.0)
    b1_weights: dict[str, float] = Field(default_factory=lambda: {"QQQ": 0.50, "BRK-B": 0.50})
    b2_weights: dict[str, float] = Field(default_factory=lambda: {"GLD": 0.40, "SCHD": 0.30, "SGOV": 0.30})


class AutoOptimizeRequest(PlanAnalyzeRequest):
    allow_qld: bool = True
    allow_trend_shield: bool = False
    allow_brk: bool = True
    allow_qqqi: bool = True
    mode: str = "auto"                     # "auto" (compares two_bucket & annual_rebal) | "two_bucket" | "annual_rebal"
    max_single_weight: float = Field(default=0.25, ge=0.15, le=0.75)
    allowed_tickers: list[str] | None = None


class SurplusCagrRequest(PlanAnalyzeRequest):
    base_min_multiple: float = Field(ge=4.0, le=65.0)
    base_mode: str = "two_bucket"
    base_b1_init_share: float = Field(default=0.70, ge=0.20, le=1.00)
    base_refill_target_yrs: float = Field(default=5.0, ge=2.0, le=12.0)
    base_b1_weights: dict[str, float]
    base_b2_weights: dict[str, float]
    actual_capital_usd: float = Field(ge=100_000.0, le=500_000_000.0)
    allowed_tickers: list[str] | None = None
    surplus_max_single: float = Field(default=0.35, ge=0.20, le=1.00)
