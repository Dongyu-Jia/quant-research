# US Tax, ROC Deferral, Roth Ladder & ACA Mechanics Reference

This reference explains the exact statutory rules encoded in `scripts/simulate_two_bucket_tax.py`
and `resources/us_tax_aca_rules.json` so users can audit, modify, and verify every calculation.

---

## 1. Tax Stacking & Why W-2 Income Changes Everything
Under the Internal Revenue Code, **Ordinary Income** always fills the lowest brackets first, and
**Preferential Income (Long-Term Capital Gains & Qualified Dividends)** stacks on top:
1. Standard Deduction offsets ordinary income first, then preferential income if deduction remains.
2. Remaining ordinary income is taxed at progressive federal brackets (10%, 12%, 22%, ...).
3. Preferential income sits atop taxable ordinary income; the portion whose cumulative stack stays
   below the 0% LTCG threshold (`~$96,700–$98,900` taxable MFJ, or `~$129k–$131k` gross AGI) is
   taxed at **0% federal rate**.
4. **3.8% NIIT (Form 8960)**: applies to `min(Net Investment Income, max(0, MAGI - threshold))`
   (`$250k` MFJ / `$200k` Single). Traditional 401(k)/IRA distributions and Roth conversions are
   exempt from NII (`IRC §1411(c)(5)`), though they still raise MAGI.
5. **W-2 Stacking Consequence**: Active W-2 wages fill the bottom of the stack, simultaneously
   disqualifying ACA Marketplace subsidies, exhausting the 0% LTCG bracket, and pushing Roth
   conversions into high marginal brackets. Always simulate **working years** separately from
   **post-W-2 years**.

---

## 2. ROC (Return of Capital) Cost-Basis Accounting
When a security distributes ROC (Form 1099-DIV Box 3 for certain options-income ETFs, or K-1 cash
distributions for pass-through MLPs):
- **While Adjusted Cost Basis > $0**: ROC is excluded from current-year AGI and ACA MAGI and reduces
  cost basis dollar-for-dollar.
- **Once Adjusted Cost Basis reaches $0**: Subsequent distributions in excess of basis are taxed as
  **Long-Term Capital Gains (LTCG)** (100% included in AGI and ACA MAGI, eligible for the 0% federal
  LTCG bracket if total income fits).
- **At Sale**: Cumulative basis reductions are recaptured (for MLPs, Section 751 "hot assets"
  depreciation recapture is taxed at ordinary rates).
- **At Death**: Under current `IRC §1014`, taxable-account holdings generally receive a step-up in
  cost basis to fair market value.
- **Retirement Account Prohibition for K-1 MLPs**: Holding partnerships inside IRA/401(k)/Roth risks
  triggering UBTI (`Box 20 Code V` > `$1,000` aggregated across all IRAs), requiring the custodian to
  file Form 990-T at compressed trust tax rates (up to 37%).

---

## 3. Account-Location Trade-Off Matrix (How to Test Placement)
Do not assume one placement fits all capital sizes; run `simulate_two_bucket_tax.py` across all three
modes and inspect the trade-offs:
- **Ordinary-Income Assets (e.g., BDCs, Bonds)** → High tax drag in Taxable; `$0` current tax and
  `$0` MAGI inside Traditional 401(k)/IRA (or Roth).
- **K-1 ROC Partnerships** → Must stay in Taxable (UBTI rule).
- **1099 ROC High-Yield Assets (e.g., options-income ETFs)**:
  - *In Taxable*: Captures ROC deferral while basis > `$0`, then LTCG rates (potentially 0% federal
    post-W-2), and delivers spendable cash before age 59.5.
  - *In Traditional 401(k)*: Eliminates future MAGI jump after basis hits `$0`, **at the cost of**
    converting preferential LTCG into 100% ordinary income upon withdrawal/conversion.
  - *In Roth IRA*: Eliminates MAGI permanently, **at the cost of** displacing uncapped growth
    compounders from the scarcest permanent tax-free compounding space.
- **Uncapped Low-Dividend Growth Assets** → Maximize long-term tax-free compounding in Roth IRA, or
  sit tax-efficiently in Taxable with controllable Specific-ID realization.

---

## 4. Pre-59.5 Liquidity & ACA Cliff Control Mechanics
1. **5-Year Roth Conversion Ladder**:
   - Roll Traditional 401(k) → Traditional IRA (tax-free).
   - Convert amounts up to the target MAGI ceiling each year into Roth IRA (taxed as ordinary income
     in the conversion year; 0% early penalty).
   - After 5 full tax years (starting Jan 1 of the conversion year), the converted principal can be
     withdrawn at **any age** with **0% tax, 0% penalty, and $0 MAGI**.
2. **Years 1–5 Bridge Liquidity (Cross-Account Swap)**:
   - Sell Specific-ID high-basis lots in Taxable for living cash (only the realized gain portion
     counts toward MAGI; returned principal is 0% tax / $0 MAGI).
   - Reinvest tax-free dividends accruing inside 401(k)/IRA into equivalent exposure to keep total
     portfolio exposure unchanged (observe the 30-day Wash Sale rule only if realizing a loss; selling
     at a gain never triggers a Wash Sale).
3. **One-Off Large Purchases Without Breaching ACA MAGI**:
   - Pair Specific-ID high-basis sales with reduced Roth conversions that year (or Tax-Loss
     Harvesting offsets);
   - Withdraw original direct Roth IRA contributions (always 0% tax, 0% penalty, $0 MAGI);
   - Split sales across Dec 30 / Jan 2 across two tax years;
   - Compare promotional financing or securities-backed liquidity (borrowed funds = $0 MAGI) against
     the dollar value of losing an entire year's ACA subsidy at the 400% FPL cliff.
