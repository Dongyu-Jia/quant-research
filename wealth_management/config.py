"""Configuration and environment loading for Track 1 (Wealth Management)."""

from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv

# Repository & package roots
REPO_ROOT = Path(__file__).resolve().parent.parent
WM_ROOT = Path(__file__).resolve().parent
DATA_DIR = WM_ROOT / "data"
CACHE_DIR = DATA_DIR / "cache"
CACHE_DIR.mkdir(parents=True, exist_ok=True)

# Load .env from repo root if present
load_dotenv(REPO_ROOT / ".env", override=False)

# Hard limits & trading conventions
MAX_UNIVERSE_SIZE = 20
TRADING_DAYS_PER_YEAR = 252
DEFAULT_LOOKBACK_YEARS = 5
DEFAULT_RISK_AVERSION = 2.5

# SEC EDGAR requires a descriptive User-Agent header
SEC_USER_AGENT = os.getenv(
    "SEC_USER_AGENT",
    "QuantResearchTrack1/1.0 (contact: dongyuj.vip@gmail.com)",
)

# Optional external API keys / GCP ADC config
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "").strip()
FINNHUB_API_KEY = os.getenv("FINNHUB_API_KEY", "").strip()
GCP_PROJECT = os.getenv("GOOGLE_CLOUD_PROJECT", "cs224n-483918").strip()
GCP_LOCATION = os.getenv("GOOGLE_CLOUD_LOCATION", "us-central1").strip()
DEFAULT_GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.8-flash").strip()
FALLBACK_GEMINI_MODELS = ("gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.1-flash-lite")

# Cloud deployment access protection & default broker settings
WM_ACCESS_PASSWORD = os.getenv("WM_ACCESS_PASSWORD", "").strip()
IBKR_HOST = os.getenv("IBKR_HOST", "127.0.0.1").strip()
IBKR_PORT = int(os.getenv("IBKR_PORT", "4002"))
IBKR_CLIENT_ID = int(os.getenv("IBKR_CLIENT_ID", "11"))
ALPACA_API_KEY = os.getenv("ALPACA_API_KEY", "").strip()
ALPACA_API_SECRET = os.getenv("ALPACA_API_SECRET", "").strip()

# Cache TTLs (seconds)
PRICE_CACHE_TTL = 6 * 3600       # 6 hours
META_CACHE_TTL = 24 * 3600       # 24 hours
FRED_CACHE_TTL = 12 * 3600       # 12 hours
SEC_CACHE_TTL = 7 * 24 * 3600    # 7 days
NEWS_CACHE_TTL = 2 * 3600        # 2 hours
LLM_CACHE_TTL = 24 * 3600        # 24 hours
