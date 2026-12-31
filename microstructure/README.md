# Track 2: Market Microstructure & Structural Arbitrage (`microstructure/`)

100% physically isolated from Track 1 (`wealth_management/`):
- **Zero cross-imports** from `wealth_management/` (enforced by `microstructure/tests/test_isolation.py`).
- **Isolated virtualenv**: `microstructure/.venv` (`microstructure/requirements.txt`).
- **Isolated env & secrets**: `microstructure/.env` (gitignored, `chmod 600`; separate `MS_IBKR_CLIENT_ID=21` and `MS_UI_PORT=8502`).
- **Isolated raw & processed storage**: `microstructure/data/raw/bundle_v1/` and `microstructure/data/processed/`.
- **Hard Databento USD guard**: every paid request quotes `metadata.get_cost()` first, caches to local Parquet, and enforces per-request & cumulative USD ceilings + audit ledger (`microstructure/data/cost_ledger.jsonl`).

## Structure
- `config.py` — Isolated Track 2 configuration loader.
- `data/universe.py` — 55-ticker US equities universe (24 leveraged ETFs, liquid single stocks, benchmarks) & 30 Nasdaq NOII imbalance symbols.
- `data/databento_client.py` — Cost-guarded Databento historical client with Parquet cache.
- `data/sec_events.py` — Free official SEC EDGAR exact-second 8-K / 10-Q / 10-K adverse-selection filter.
- `data/corporate_actions.py` — Split & cash-dividend adjustment factors for cross-day overnight PnL.
- `data/download_bundle.py` — One-shot cost-audited bundle downloader (`bundle_v1/`, Google Drive backup ready).
- `data/feature_store.py` — Fast DuckDB ETL producing zero-lookahead `daily_panel.parquet`.
- `signals/leveraged_etf_flow.py` — Strategy 1: Leveraged ETF mechanical closing rebalancing flow.
- `signals/moc_imbalance.py` — Strategy 2: Official Nasdaq NOII (`XNAS.ITCH` `imbalance`) closing auction momentum & fade.
- `signals/cross_sectional_rev.py` — Strategy 3: Market-neutral cross-sectional liquidity-shock residual reversion.
- `signals/etf_basis_arb.py` — Strategy 4: Delta-neutral Leveraged ETF vs. Underlying intraday NAV basis arbitrage.
- `signals/kalshi_arb.py` — Strategy 5: Free US CFTC-regulated Kalshi live event/maker scanner.
- `backtest/engine.py` — Realistic execution friction model (minute-level observed `bbo-1m` spreads, IBKR Pro fees, overnight short borrow, QQQ/SPY Beta & Alpha t-stat).
- `backtest/run_research.py` — Full In-Sample / Out-of-Sample (2026) & 1.5x cost stress-test runner.

## Commands
```bash
# Run isolation & backtest-integrity unit tests
PYTHONPATH=. microstructure/.venv/bin/pytest microstructure/tests -v

# Dry-run free cost audit ($0.00)
PYTHONPATH=. microstructure/.venv/bin/python -m microstructure.data.download_bundle --dry-run

# Build processed feature panel & run full IS/OOS research suite
PYTHONPATH=. microstructure/.venv/bin/python -m microstructure.backtest.run_research

# Run live free Kalshi US prediction market scanner
PYTHONPATH=. microstructure/.venv/bin/python -m microstructure.signals.kalshi_arb
```
