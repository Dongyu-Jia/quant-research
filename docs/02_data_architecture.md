# 02. Data Architecture (Two-Track Separation)

Data quality requirements for long-term wealth management and short-term market microstructure are fundamentally different. Never mix free EOD/IEX-only feeds into microstructure backtests, and never overpay for tick feeds when building quarterly asset allocation.

---

## Track 1: `wealth_management/` (Free, Institutional-Grade)

| Data Type | Recommended Source | Cost | Notes & Pitfalls |
| :--- | :--- | :--- | :--- |
| Adjusted EOD OHLCV (ETFs & Stocks) | `yfinance` / **Tiingo** / **Stooq** | Free | Always use dividend/split-adjusted prices (`Adj Close`) for total return calculations; cross-check corporate actions on Tiingo. |
| Macro & Rates (Yields, CPI, VIX, Spreads) | **FRED API** (Federal Reserve Bank of St. Louis) | Free | Official benchmark series (`DGS10`, `DGS3MO`, `CPIAUCSL`, `BAMLH0A0HYM2`, `VIXCLS`). |
| Fundamentals & FCF / SBC | **SEC EDGAR XBRL API** (`edgartools`) / FMP | Free (EDGAR) | Avoid look-ahead bias: always align financials by **filing date (`filed`)**, never fiscal period end date! |
| Academic Factor Benchmarks | **Ken French Data Library** | Free | Century-long US/Global FF5 + Momentum factor returns for benchmarking and attribution. |

---

## Track 2: `microstructure/` (Clean Consolidated Tape & Auction Data)

| Data Type | Recommended Source | Cost (2026) | Notes & Pitfalls |
| :--- | :--- | :--- | :--- |
| **Historical Auction Imbalance (MOC/MOO) + L2/L3 + Minute/Tick** | **Databento** (US Equities: NYSE Integrated / Nasdaq ITCH `imbalance` schema) | **\$125 free credit**, then pay-as-you-go (~**\$0.40/GB**) | Gold standard for closing-auction distortion, MOC imbalance, and order-flow research without a fixed monthly subscription. |
| **Bulk Historical Minute / Second Bars (Consolidated SIP)** | **Polygon.io (Massive)** | Basic \$0 (2Y, 5 req/min); **Starter \$29/mo** (5Y unlimited + Flat Files); Developer \$79/mo (10Y + Trades) | Best cost-effective option for pulling full-market 1-min bars across leveraged ETFs & underlying stocks. |
| **Prototyping Only (Caution!)** | **Alpaca Basic** | Free (back to 2016, 200 req/min) | **Warning**: Free tier is **IEX-only (~2–3% of market volume)** + 15-min delayed. Never trust IEX volume for closing liquidity/auction research; upgrade to SIP (\$99/mo) or use Databento/Polygon instead. |
| **Live Execution & Real-Time Feeds** | **Interactive Brokers (IBKR Pro)** | Non-pro US equities + auction feeds ~\$4.50–\$15/mo | Use Databento/Polygon for clean historical backtesting, and IBKR API (`ib_async`) for live paper/production execution and real-time MOC imbalance feeds. |
| **News / SEC Event Filter** | **SEC EDGAR 8-K real-time RSS/API** + Polygon News | Free / Included | Mandatory adverse-selection filter: never fade a closing price spike caused by a fresh 8-K / earnings release. |

---

## Four Fatal Data Pitfalls to Enforce in All Backtests
1. **Survivorship Bias**: Never test cross-sectional stock strategies on today's index constituents only; include delisted tickers (Databento / Polygon / Norgate).
2. **Look-Ahead Bias**: Fundamentals must be timestamped at **SEC filing publication timestamp**; daily signals at 16:00 close cannot assume execution at the exact same 16:00 close without modeling auction/slippage.
3. **Partial-Venue Volume Illusion**: Never use IEX-only or Yahoo intraday volume to measure institutional closing flow — always use Consolidated Tape (SIP) or primary exchange auction feeds (NYSE/Nasdaq).
4. **Adjusted Price Distortion in Microstructure**: Use unadjusted prices for actual share counts, tick size, spread in cents, and dollar-volume thresholds; use adjusted returns for overnight gap PnL across splits/dividends.
