# Track 2: Market Microstructure & Arbitrage (市场微结构套利交易)

Independent short-horizon structural arbitrage & liquidity-provision engine.

- `data/` — Databento / Polygon / IBKR loaders for consolidated minute bars, NYSE/Nasdaq auction imbalances, and SEC 8-K event filters.
- `signals/` — Leveraged ETF closing rebalancing flow, MOC imbalance reversion, index-rebalancing flows, residual liquidity-shock mean reversion, OFI / volatility breakout.
- `backtest/` — Realistic transaction cost, bid-ask spread, auction execution, and walk-forward validation harness.
