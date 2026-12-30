# Project Context & Handoff

## Owner Preferences & Constraints
- Address the user as **总督**.
- **Jurisdiction / Compliance**: US-compliant accounts only (no offshore Binance/OKX/Bybit derivatives, no Polymarket). Legally accessible venues: US Equities/Options/Futures (IBKR Pro), US-regulated crypto perps/futures (Coinbase Financial Markets, Kraken Pro, CME), US-regulated prediction markets (Kalshi).
- **Execution style**: Make sensible micro-decisions autonomously; avoid asking trivial choices.
- **Preferred Default Universe (Track 1)**: Growth (`QQQ`, `QLD`, `XLG`), Gold (`GLD`), High-Income / Dividend / MLP / BDC / Option-Income (`SCHD`, `EPD`, `MO`, `MPLX`, `MAIN`, `ARCC`, `HTGC`, `QQQI`; alternate BDCs in catalog: `BXSL`, `OBDC`, `CSWC`), Cash & Treasuries (`SGOV`, `TLT`).

## Strict Two-Track Architecture
The repository is intentionally split into **two completely independent tracks** (separate code, data tiers, risk models, and evaluation criteria):

### Track 1: `wealth_management/` (中长期财富管理 / 守富引擎)
- **Horizon**: Monthly / Quarterly / Multi-year.
- **Role**: Disciplined capital preservation & steady compounding (Sharpe ~0.7–1.0, low drawdown).
- **Core framework**:
  - Risk Parity + Multi-Factor (Value, Quality, Low-Volatility) + Reverse DCF / FCF Yield / Black-Litterman (`Π = γ Σ w_mkt`).
  - Portfolio sizing: Constrained No-Borrowing Efficient Frontier + Half-Kelly risk aversion (`γ = 2`, tangent slope `dμ/dσ = 2σ`), daily EWMA volatility crash-guard circuit breaker, quarterly/band rebalancing (trade back to band edge, not center) + cash-flow rebalancing.
- **Data stack (100% Free)**: `yfinance` / Tiingo (adjusted EOD), FRED API (rates/macro), SEC EDGAR XBRL (`edgartools`, strictly aligned by filing date), Ken French Data Library.
- **Immediate Milestone 1**: Build `wealth_management/data/` + `wealth_management/models/` + `wealth_management/portfolios/` using 15Y ETF data (US Equities, Treasuries, Gold, Commodities, Quality/Value ETFs) and run a walk-forward backtest comparing 60/40 vs Risk Parity vs Unlevered Frontier + EWMA Crash Guard.

### Track 2: `microstructure/` (市场微结构与高确定性套利 / 发家引擎)
- **Horizon**: Minutes / Closing Auction (15:30–16:00 EST) / Overnight / 1–5 Days.
- **Role**: High-Sharpe (S >= 2.0), low-beta structural alpha driven by mechanical/forced flows and passive Maker execution (not HFT latency racing against HRT/Jane Street).
- **Core target edges**:
  1. Single-stock 2x Leveraged ETF daily closing rebalancing flow (`A * L(L-1) * r`) + overnight mean reversion.
  2. NYSE/Nasdaq Closing Auction (MOC) imbalance liquidity-distortion reversion (filtered by SEC 8-K / news vacuum to avoid adverse selection).
  3. Index rebalancing MOC flows & post-effective reversion.
  4. Cross-sectional liquidity-shock residual reversion & Kalshi prediction-market structural arbitrage (optional expansion).
- **Data stack**: **Databento** (\$125 free credit, pay-as-you-go ~\$0.40/GB — US Equities + official NYSE/Nasdaq `imbalance` schema) or **Polygon.io (Massive)** Starter (\$29/mo); **never** use Alpaca Free IEX-only volume for closing microstructure research. Live execution via IBKR Pro (`ib_async`).
- **Immediate Milestone 2**: Once Databento (or Polygon) API key is placed in local `.env`, pull consolidated 1-min bars + 15:50–16:00 official MOC imbalances for high-vol single-stock leveraged ETF underlyings (e.g., NVDA, TSLA, MSTR) and validate net-of-cost Sharpe & overnight reversion.

## Prior Conversation Reference
- Original strategy & theory session ID: `0c831f02-ad66-478c-8811-b2ecb200896e` ("华尔街有效交易策略解析").
- Interactive Efficient Frontier / Kelly widget artifact: `/Users/dongyujia/.gemini/antigravity/brain/0c831f02-ad66-478c-8811-b2ecb200896e/kelly_frontier.html`.
- Existing reference memos: `docs/01_quant_foundations.md`, `docs/02_data_architecture.md`.
