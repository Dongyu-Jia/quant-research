"""Isolated configuration for Track 2 (`microstructure/`).

Reads strictly from `microstructure/.env` (never touches Track 1 config or cache).
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import dotenv_values

MS_ROOT = Path(__file__).resolve().parent
MS_ENV_PATH = MS_ROOT / ".env"
RAW_DIR = MS_ROOT / "data" / "raw"
PROCESSED_DIR = MS_ROOT / "data" / "processed"
COST_LEDGER_PATH = MS_ROOT / "data" / "cost_ledger.jsonl"


@dataclass(frozen=True)
class Track2Config:
    databento_api_key: str
    max_request_usd: float
    max_total_usd: float
    sec_user_agent: str
    ibkr_host: str
    ibkr_port: int
    ibkr_client_id: int
    ui_port: int


def load_config() -> Track2Config:
    env_file_vals = dotenv_values(MS_ENV_PATH) if MS_ENV_PATH.exists() else {}

    def _get(name: str, default: str = "") -> str:
        val = env_file_vals.get(name)
        if val is not None and str(val).strip() != "":
            return str(val).strip()
        return os.environ.get(name, default).strip()

    return Track2Config(
        databento_api_key=_get("DATABENTO_API_KEY"),
        max_request_usd=float(_get("MS_DATABENTO_MAX_REQUEST_USD", "2.00")),
        max_total_usd=float(_get("MS_DATABENTO_MAX_TOTAL_USD", "25.00")),
        sec_user_agent=_get(
            "MS_SEC_USER_AGENT",
            "QuantResearchTrack2/1.0 (contact: quant-research@example.com)",
        ),
        ibkr_host=_get("MS_IBKR_HOST", "127.0.0.1"),
        ibkr_port=int(_get("MS_IBKR_PORT", "4002")),
        ibkr_client_id=int(_get("MS_IBKR_CLIENT_ID", "21")),
        ui_port=int(_get("MS_UI_PORT", "8502")),
    )
