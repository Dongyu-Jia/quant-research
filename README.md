# Quant Research

Private quantitative research repository strictly separated into two independent tracks:

1. **`wealth_management/` — 中长期财富管理（守富引擎）**
   - Horizon: Monthly / Quarterly / Multi-year
   - Objective: High risk-adjusted compounding, low drawdown, cycle resilience
   - Core toolkit: Risk Parity, Multi-Factor (Value/Quality/Low-Vol), Reverse DCF & FCF Yield, Black-Litterman, Constrained Efficient Frontier + Half-Kelly, Daily EWMA Crash Guard
   - Data tier: Free institutional-grade EOD + Macro + SEC EDGAR filings

2. **`microstructure/` — 市场微结构与套利交易（高夏普 Alpha 引擎）**
   - Horizon: Minutes / Closing Auction (15:30–16:00) / Overnight / 1–5 Days
   - Objective: High Sharpe (S >= 2.0), low beta to broad market, structural/mechanical edge
   - Core toolkit: Single-stock Leveraged ETF closing rebalancing flows, NYSE/Nasdaq MOC auction imbalance reversion, Index rebalancing flows, Cross-sectional liquidity-shock reversion, Order-flow (OFI) & Volatility breakout
   - Data tier: Consolidated SIP minute/second bars, L2/L3 order book & official Auction Imbalance feeds (Databento / Polygon / IBKR)

## Repository Layout

```text
quant-research/
├── Dockerfile             # Multi-stage cloud production container (Cloud Run / Fly.io / VPS)
├── docker-compose.yml     # Workbench + optional headless IB Gateway (private network)
├── .env.example           # Env template (LLM keys, cloud auth password, IBKR/Alpaca)
├── docs/                  # Theoretical notes, math derivations, data maps, cloud/IBKR guide
├── scripts/               # Local launcher & Google Cloud Run deployment scripts
├── wealth_management/     # Track 1: Long/medium-term asset allocation, fundamentals & execution
│   ├── data/              # yfinance, FRED, SEC EDGAR PIT FCF, Yahoo RSS news, Universe filter
│   ├── models/            # arch GARCH/EWMA + Ledoit-Wolf/RMT cov, 5-source mu, Kelly/Unlevered solvers
│   ├── portfolios/        # Strict anti-lookahead walk-forward backtest engine
│   ├── execution/         # One-click rebalance engine (IBKR ib_async, Alpaca REST, PaperSim)
│   ├── api/               # FastAPI server + optional cloud Basic Auth middleware
│   └── ui/                # React + TypeScript + Tailwind + Plotly workbench
└── microstructure/        # Track 2: Short-term structural arbitrage & market microstructure
    ├── data/
    ├── signals/
    └── backtest/
```
