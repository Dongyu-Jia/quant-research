---
name: two-bucket-tax-architect
description: >-
  Open-source quantitative methodology, backtest scripts, and US tax/ACA simulation toolkit for
  individual two-bucket cash-flow portfolios. Use when a user wants to evaluate income vs. growth
  assets with reproducible Python backtests, compare isolated Sharpe against two-bucket
  minimum-capital optimization, audit real dividend stability / P/B valuation / regulatory tax
  frictions (K-1 ROC, 25% RIC rule, SEC AFFE, UBTI), or simulate multi-year US Federal/State taxes,
  Roth conversion ladders, and ACA 400% FPL healthcare subsidies using deterministic scripts.
---

# Two-Bucket Cash-Flow & US Tax Research Toolkit

## Philosophy: Give People the Methodology & Scripts, Never Canned Stock Picks

Market valuations, yields, interest rates, and tax brackets change every year. Hardcoded portfolio
conclusions go stale and mislead investors. **Do NOT prescribe fixed ticker weights from memory.**
Instead, guide the user through a **4-stage reproducible research & stress-test workflow** using the
bundled scripts so every conclusion is freshly derived from live data and the user's own constraints.

### First-Principles Framing for Individual Investors
Individuals lose when trying to out-trade institutional hedge funds on short-term alpha. Individuals
have structural advantages in three measurable dimensions — all testable with the scripts below:
1. **Objective Function Alignment**: When an investor splits wealth into an **Income Base** (funding
   living cash flow) and an **Attack Bucket** (untouched long-term compounding), optimizing the Income
   Base for isolated Sharpe ratio is mathematically misaligned. Test the **Minimum-Capital Stable
   Cash-Flow Objective** instead: minimize capital locked in the Income Base subject to crisis
   dividend floor, post-dividend real principal preservation, and diversification bounds.
2. **Structural / Regulatory Friction Screening**: Audit why certain asset classes are excluded from
   mainstream passive indexes or ETFs (e.g., 25% RIC cap / C-Corp DTL drag, SEC AFFE double-counting,
   K-1 / UBTI / Ordinary Income tax frictions) and measure whether current valuation (`P/NAV`, `EV/EBITDA`,
   `PE`) prices in a genuine discount or has already been bid up.
3. **Multi-Year Tax & Healthcare Coupling**: Evaluate after-tax, after-healthcare cash flow across
   account shells (`Taxable`, `Traditional 401(k)/IRA`, `Roth IRA`) rather than pre-tax headline yield.

---

## Reproducible 4-Stage Research Protocol

### Stage 1: Live Fundamental, Dividend & Crisis-Drawdown Audit
Never trust headline yields or LLM memory. Run [audit_assets.py](./scripts/audit_assets.py) against
the user's candidate tickers (and benchmark proxies) to measure:
- Actual trailing 12-month cash distributions from dividend history (not unreliable metadata fields);
- Multi-year annual cash dividend per-share trajectories & worst YoY dividend cut;
- Peak-to-trough returns across historical bear regimes (2008 GFC, 2020 Covid, 2022 Rate Hike, 2025);
- Live valuation anchors (`P/B` / `P/NAV` for financials & BDCs, `Forward PE` & `EV/EBITDA` for pipelines/equities);
- Monthly return correlation matrix across candidates and attack-bucket proxies.

```bash
python3 ./scripts/audit_assets.py \
  --tickers EPD MPLX ARCC OBDC MAIN QQQI SCHD XLU XLP \
  --benchmarks SPY QQQ BRK-B GLD SHY \
  --start 2012-01-01
```

*Verification rule*: Before accepting any high-yield asset, inspect (a) whether raw price decay ate
its dividends in manual DRIP vs. simple total return, (b) whether its `P/B` sits below or above fair
`ROE / Ke`, and (c) whether its dividend stability survived past rate and recession shocks.

### Stage 2: Objective-Function Comparison (Isolated Sharpe vs. Two-Bucket Minimum Capital)
Run [optimize_two_bucket.py](./scripts/optimize_two_bucket.py) to compare how weights shift when
changing:
1. **Backtest regime window** (short live window vs. 7-year post-reform cycle vs. 13-year full cycle,
   explicitly exposing overfitting / lookback bias);
2. **Optimization objective**:
   - *Isolated Max-Sharpe* (`max (mu - rf) / sigma` on the Income Base alone);
   - *Minimum-Variance* (`min sigma`);
   - *Two-Bucket Minimum Capital* (`max sustainable yield` subject to `min_seg <= w <= max_seg`,
     `post-dividend real price growth >= g_min`, and `crisis dividend floor >= floor_min`);
3. **Combined Two-Bucket Terminal Wealth**: simulate fixed annual living cash flow funded by the
   Income Base with all remaining capital compounding untouched in the user's Attack Bucket, and
   compare against holding dead cash waiting for `-25%/-30%` crashes.

```bash
python3 ./scripts/optimize_two_bucket.py \
  --min-seg 0.05 --max-seg 0.35 \
  --total-wealth 2500000 --annual-spend 100000 \
  --min-price-growth 0.015 --min-div-floor 0.84
```

### Stage 3: Multi-Year US Tax, ROC Depletion, Roth Ladder & ACA Cliff Simulation
Run [simulate_two_bucket_tax.py](./scripts/simulate_two_bucket_tax.py) (zero external dependencies,
pure Python 3 stdlib) to stress-test **account placement** (`bdc_in_ret` vs. `bdc_qqqi_in_ret` vs.
`all_taxable`), ROC cost-basis depletion timelines, 5-year Roth Conversion Ladder unlocking, state
taxes across 10 US states, and CMS age-curved ACA 400% FPL subsidies:

```bash
python3 ./scripts/simulate_two_bucket_tax.py \
  --state WA --household 3_family --age 40 \
  --placement bdc_in_ret --solve-max-base \
  --target-magi 78000 --attack-div 9500 \
  --trad-401k 700000 --roth 100000 --bridge-sell 40000
```

*Always run sensitivity sweeps* across at least:
- All three placement modes (`--placement bdc_in_ret`, `bdc_qqqi_in_ret`, `all_taxable`);
- Both the user's current state and a 0%-income-tax benchmark state (`WA`/`TX`);
- Explicit ROC exhaustion years (checking whether Year 15–20 MAGI breaches the ACA cliff after all
  cost basis reaches `$0`).

### Stage 4: Present Evidence, Trade-offs & Sensitivity — Not Blind Prescriptions
When reporting to the user:
1. Show the exact command inputs, date range, and assumptions used in each script run;
2. Present trade-offs side by side (e.g., cash yield vs. principal growth vs. crisis dividend floor;
   Taxable ROC vs. Traditional 401(k) ordinary-rate conversion vs. Roth uncapped growth opportunity cost);
3. Explicitly call out structural guardrails that must be verified against current law/filings:
   - W-2 tax stacking impact (working years vs. post-W-2 years);
   - UBTI / Form 990-T risk if K-1 partnerships are placed in retirement accounts;
   - Multi-state K-1 filing obligations vs. CPA cost at large position sizes;
   - SEC filing checks for BDC NAV per share and non-accrual rates.

---

## Methodology References & Statutory Data (Load On Demand)

- Quantitative evaluation framework (how to audit structural frictions, `P/B = ROE/Ke`, molecule-level
  business risk, dead-cash drag vs. cash-flow rebalancing): [methodology-framework.md](./references/methodology-framework.md)
- US statutory tax & ACA calculation mechanics (tax stacking rules, ROC basis depletion math, 5-year
  Roth ladder rules, Specific-ID liquidity tactics): [us-tax-aca-mechanics.md](./references/us-tax-aca-mechanics.md)
- Statutory 2026/2027 US Federal/State tax & ACA rule tables (open MIT JSON): [us_tax_aca_rules.json](./resources/us_tax_aca_rules.json)
