# Architecture Context & Engineering Guidelines

## Strict Two-Track Separation
This repository is intentionally split into **two completely independent tracks** with separate codebases, data tiers, risk models, and evaluation criteria (enforced by automated isolation tests in `microstructure/tests/test_isolation.py`):

### Track 1: `wealth_management/` (Long/Medium-Term Wealth Management & Single-Asset Playground)
- **Horizon**: Monthly / Quarterly / Multi-year.
- **Role**: Disciplined capital preservation, transparent valuation auditing, and steady risk-adjusted compounding.
- **Core modules (1 → 6 + Playground)**:
  1. **Universe & Screening**: Dynamic multi-asset catalog (Growth ETFs, Gold, High-Yield Dividend/MLP/BDC/Option-Income, Cash/Treasuries, Blue-Chip Stocks) with historical return/covariance preview.
  2. **Risk & Denoised Covariance**: Decoupled volatility forecasting (EWMA, GARCH, Yang-Zhang) + multi-horizon blended Ledoit-Wolf / Marchenko-Pastur RMT denoised covariance matrix.
  3. **Multi-Source Expected Return Engine (`μ`) + 3.1 Prediction Accuracy Audit**: Combines Reverse-Implied Equilibrium Prior, Rolling 5Y OLS, Fundamental Valuation (SEC 10-K/10-Q Rolling TTM P/E & Look-Through ETF P/FCF with 3×3 Earnings × Multiple scenarios), Analyst Consensus, LLM News Valuation, and Subjective Targets — plus out-of-sample Rank IC / RMSE / Cross-Sectional $R^2$ auditing.
  4. **Constrained Convex Solver**: Unlevered Frontier, Full/Half Kelly, Risk Parity / Min-Var with single-stock cap, sector cap, minimum assets/sectors, and cash controls.
  5. **Strict Anti-Lookahead Walk-Forward Backtest**: Point-in-Time SEC alignment (`filed` date), FRED 3M T-Bill risk-free rate, benchmark comparison (QQQ, SPY, 60/40, Equal-Weight), and interactive holdings snapshot table.
  6. **One-Click Execution**: PaperSim, IBKR (`ib_async`), and Alpaca REST with Sell-First ordering, What-If preview, and live-port interlocks.
  7. **Independent Playground**: Single-asset valuation & trend-channel percentile lab, threshold breach event study (30D/90D/1Y annualized return & MFE), and causal strategy suite (`SMA200`, `30D/90D/1Y Active Event Ledger` with one-way Price-In & Falsification, `Combo`, and `Single-Event Overwrite`).
- **Data stack ($0.00)**: `yfinance`, FRED CSV, SEC EDGAR XBRL CompanyFacts, Yahoo Finance RSS.

### Track 2: `microstructure/` (Market Microstructure & Structural Arbitrage Research)
- **Horizon**: Minutes / Closing Auction (15:30–16:00 ET) / Overnight / 1–5 Days.
- **Role**: Empirical hypothesis testing of mechanical flows, auction imbalances, passive volatility-band market making, and options VRP under realistic execution friction (`bbo-1m` spreads, IBKR Pro fees, borrow costs, and strict chronological IS/OOS splits).
- **Data stack**: Databento (with hard per-request and cumulative USD cost guards + Parquet caching), SEC EDGAR 8-K exact-timestamp adverse-selection filter, and free US-regulated Kalshi API scanner.

## Core Reference Docs
- [Design Philosophy & Empirical Lessons](docs/DESIGN_PHILOSOPHY.md)
- [Quickstart Tutorial & Live Demo Guide](docs/TUTORIAL_AND_DEMO.md)
- [Quantitative Finance Foundations](docs/01_quant_foundations.md)
- [Two-Track Data Architecture](docs/02_data_architecture.md)
- [Cloud Deployment & IBKR Execution Guide](docs/03_cloud_deployment_and_ibkr.md)
