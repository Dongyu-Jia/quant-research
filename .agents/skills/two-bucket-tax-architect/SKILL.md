---
name: two-bucket-tax-architect
description: >-
  Open-source personal wealth, two-bucket cash-flow, and US retirement tax/ACA subsidy architect.
  Use when a user asks how to structure a personal portfolio for early retirement (FIRE), stable
  dividend cash flow, two-bucket (Income Base + Growth Attack) allocation, US tax-location across
  Taxable / Traditional 401(k) / Roth IRA, ROC cost-basis deferral (EPD/MPLX/QQQI), BDC P/B
  valuation (ARCC/OBDC/MAIN), 5-year Roth Conversion Ladders, staying under the ACA 400% FPL
  healthcare subsidy cliff, or evaluating whether traditional wealth management / hedge-fund
  strategies fit individual investors.
---

# Two-Bucket Cash-Flow & US Tax Architect

## Core Philosophy (Read First — Why Individuals Lose When Copying Hedge Funds)

Individual investors lose when they compete with Citadel or Renaissance on short-term trading alpha.
Individuals **structurally beat Wall Street institutions** on three arenas institutions cannot legally touch:

1. **Zero Redemption Pressure & Two-Bucket Compounding**: You never have quarterly client redemptions. Split wealth into two decoupled buckets:
   - **Bucket 1 — Income Base (生息底座)**: Engineered NOT for isolated Sharpe ratio, but for **minimum capital required to produce stable, inflation-resilient living cash flow** — liberating maximum capital for Bucket 2.
   - **Bucket 2 — Attack / Compounding Bucket (进攻桶)**: Uncapped long-term compounders (`QQQ` / `VOO` / `BRK-B` / `BN` / `FFH` / `GLD`) held untouched through bear markets.
2. **Regulatory-Friction Cash-Flow Alphas (Where Trillions of Passive Index Dollars Are Banned)**:
   - **Pure K-1 Midstream MLPs (`EPD`, `MPLX`)**: Excluded from S&P 500; mutual funds/ETFs are capped at 25% MLPs under the Investment Company Act (`25% RIC Rule`) or forced to pay 21% C-Corp tax (`AMLP`/`MLPA` suffer massive structural tax drag). Direct holding yields ~6%–8% with 80%–90% Return of Capital (ROC) tax deferral.
   - **Blue-Chip Private Credit BDCs (`ARCC`, `OBDC`, `MAIN`)**: Excluded from S&P 500 & Russell 2000 since 2014 due to the SEC's **AFFE (Acquired Fund Fees and Expenses)** double-counting rule, and avoided by high-W-2 retail investors due to ordinary-income taxation.
3. **US Personal Tax & ACA Healthcare Engineering**:
   - US tax law heavily taxes W-2 labor (~40%–50% combined marginal rate) while rewarding capital structures: **ROC deferral (0 current MAGI)** + **0% Federal LTCG/Qualified Dividend bracket** (up to ~$131k gross MFJ) + **401(k) → Roth 5-Year Conversion Ladder** + **ACA 400% FPL Marketplace subsidies**.

---

## Mandatory Golden Rules (Never Violate)

1. **Wrong Objective Function Trap**: Never optimize the Income Base for isolated Sharpe ratio — that overloads low-yield defensive ETFs (`SCHD`/`XLU` at 3%) and starves the Attack Bucket. Optimize for **maximum sustainable after-tax cash yield** subject to:
   - Worst-year crisis dividend retention ≥ 85%;
   - Post-dividend principal growth ≥ 1.5%–2.5%/yr (prevents NAV-decay traps like `QYLD`);
   - Segment diversification bounds (`5% <= segment <= 35%`).
   - **Default Optimal 4-Segment Income Base (~9.1% blended yield)**:
     - **35% Midstream Oil & Gas MLPs** (`EPD` 23% + `MPLX` 12% — ~6.5% yield, ~85% ROC, NGL petrochemicals + natural gas hedge electrification)
     - **25% Top BDCs** (`ARCC` 17% + `OBDC` 8% — ~11.4% yield, buy only below P/NAV anchor: `ARCC < 0.95x`, `OBDC < 0.80x`)
     - **25% Nasdaq-100 High-Income Options ETF** (`QQQI` — ~14.0% yield, ~95% ROC in Years 1–7, low correlation hedge vs value/credit)
     - **15% Dividend Growth & Power Grid** (`SCHD` 7.5% + `XLU` 7.5% — ~3.0% yield, +5%–7%/yr dividend growth + direct electrification/grid hedge)
2. **Strict 3-Account Tax Location (The Golden Placement)**:
   - **Taxable Brokerage (`普通账户`)**:
     - **MUST hold `EPD` / `MPLX`** — NEVER put K-1 MLPs in IRA/401(k)/Roth (UBTI > $1,000 triggers Form 990-T trust tax up to 37%!).
     - **RECOMMENDED for `QQQI`** when Income Base is capped at $900k–$1.0M: earns ~95% ROC Years 1–7, then 0% Federal LTCG Years 8+ (when W-2 = $0), delivers spendable cash immediately at age 40, and avoids turning LTCG into 401(k) ordinary income or wasting Roth uncapped growth slots.
     - Holds `SCHD` / `XLU` + remainder of Attack Bucket.
   - **Traditional 401(k) / IRA**:
     - **PRIORITY #1: Fill with BDCs (`ARCC` / `OBDC`)** — shields 100% ordinary-rate dividends at 0% current tax and $0 MAGI.
     - Only move `QQQI` into 401(k)/Roth if the user wants an oversized Income Base ($1.2M–$1.8M) where Year-8 QQQI basis exhaustion would otherwise breach the ACA 400% cliff.
   - **Roth IRA**:
     - **PRIORITY #1: Uncapped pure compounders (`QQQ` / `BN` / `BRK-B`)** — permanent 0% tax, $0 MAGI compounding without call-option upside caps.
3. **Cap the Income Base**: Once Income Base reaches ~$900k–$1.0M (generating ~$70k–$90k/yr across accounts while staying strictly under the $80k MAGI line even after Year-17 full ROC depletion), **put every extra dollar into the Attack Bucket**.
4. **W-2 Stacking Trap**: Always warn working clients that high W-2 wages sit at the bottom of the tax stack, instantly eliminating ACA subsidies, the 0% LTCG bracket, and low-tax Roth conversions. The full tax/ACA engine activates **after W-2 stops**.
5. **Never Hallucinate Numbers**: Always run the bundled deterministic calculator script before quoting year-by-year taxes, MAGI, ACA subsidies, or safe base caps.

---

## Execution Workflow

When a user asks for a personal portfolio, early-retirement cash-flow plan, or US tax/ACA plan:

1. **Gather Minimal Real Inputs** (use sensible defaults if unspecified, state assumptions clearly):
   - Living state (`WA`, `TX`, `NV`, `FL`, `CA`, `NY_NYC`, `AZ`, `IL`, `GA`, `HI`), household size (`1_single`, `2_couple`, `3_family`, `4_family`), start age (default `40`).
   - Total investable assets, Traditional 401(k)/IRA balance, Roth IRA balance, target annual spend, and whether they still have W-2 income.
2. **Run the Deterministic 21-Year Simulator** (zero external dependencies, pure Python 3 stdlib):
   ```bash
   python3 ./scripts/simulate_two_bucket_tax.py \
     --state WA --household 3_family --age 40 \
     --placement bdc_in_ret --solve-max-base \
     --target-magi 78000 --attack-div 9500 \
     --trad-401k 700000 --roth 100000 --bridge-sell 40000
   ```
   - Use `--placement bdc_qqqi_in_ret` to compare putting both BDC + QQQI in retirement accounts, or `--placement all_taxable` to show why putting BDC in Taxable fails.
   - Omit `--solve-max-base` and pass `--base 920000` to test an exact Income Base size.
3. **Verify & Present**:
   - Present the exact dollar shopping list split by account (`Taxable` vs `Traditional 401(k)` vs `Roth IRA`).
   - Highlight key milestones: Years 1–5 (high-basis cross-account swap + heavy Roth conversion), Year 6 (Roth ladder unlocks 0-tax/0-MAGI cash), Year 8 (`QQQI` basis hits $0 → 0% LTCG window!), Year 17 (`EPD`/`MPLX` basis hits $0), and Age 59.5+ (full Roth vault unlock).
   - Explain real-world execution tips when relevant (Specific-Lot high-basis sales for one-off car purchases, Cash-Flow Rebalancing using dividends to buy whichever bucket is cheapest without triggering capital gains).

---

## Reference Deep-Dives & Open Data Pack (Load Only When Needed)

- Full audited open-source dataset (2026-12-31 asset yields/ROC/P-NAV/2020–2026 annual dividends, 2026/2027 IRS & ACA statutory schedules, 10-state tax & COL profiles): [market_and_tax_data.json](./resources/market_and_tax_data.json)
- Structural alpha mechanics (K-1 multi-state filing, 25% RIC rule, SEC AFFE rule, BDC P/B formula `P/B = ROE/Ke`, midstream molecule electrification test, P&C insurance float): [institutional-alpha-map.md](./references/institutional-alpha-map.md)
- Detailed US tax brackets, ACA 400% FPL cliff rules, 5-year Roth Conversion Ladder, W-2 stacking mechanics, and one-off large purchase playbooks: [us-tax-aca-playbook.md](./references/us-tax-aca-playbook.md)
