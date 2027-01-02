# Quantitative Evaluation & Stress-Test Methodology

This reference documents **how to test and evaluate** income and compounding assets from first
principles rather than relying on static conclusions.

---

## 1. Auditing Real Total Return & Dividend Integrity (`audit_assets.py`)
Never rely on a website's headline dividend yield or price-only chart. Always audit four checks:
1. **Manual Cash-Dividend Audit**: Sum actual cash payouts over the trailing 12 months divided by
   current unadjusted close price. Compare **Simple Total Return** `(P_end + Sum(Divs)) / P_start`
   against **Manual DRIP** and dividend-adjusted close to catch distribution/price-erosion traps
   (where a 12%–14% cash yield masks a -30% price decline).
2. **Annual Dividend Stability Series**: Compute year-by-year total cash dividends per share across
   multiple macro regimes (recession, zero rates, 5%+ rate hikes, rate cuts) and record `min YoY %`
   and cumulative multi-year dividend growth.
3. **Bear-Market Stress Matrix**: Measure exact peak-to-trough returns across distinct historical
   episodes (e.g., 2000–2002, 2007–2009, 2018 Q4, Feb–Mar 2020, 2022 Rate Hike, Apr 2025) to verify
   which assets actually hold up when equities fall.
4. **Cross-Asset Correlation Matrix**: Compute monthly return correlations across every candidate
   segment AND the investor's Attack Bucket proxies (`SPY`/`QQQ`). Diversification only works if
   income streams respond to genuinely distinct drivers (commodity throughput, floating credit spreads,
   options volatility, regulated power utilities, consumer/industrial earnings).

---

## 2. Structural & Regulatory Friction Checklist
When screening for potential institutional mispricings, test whether an asset faces **non-fundamental
regulatory barriers** rather than business decay:
- **ETF / Index Eligibility Checks**:
  - *Investment Company Act 25% RIC Cap*: Pass-through ETFs/mutual funds cannot hold >25% MLPs.
    Compare direct K-1 MLPs vs. C-Corp wrapped MLP ETFs (which accrue fund-level ~21% corporate
    Deferred Tax Liability inside NAV + high expense ratios) vs. ≤25% RIC midstream ETFs.
  - *SEC AFFE Rule (Acquired Fund Fees & Expenses)*: Registered 1940-Act funds (such as BDCs) trigger
    expense-ratio double-counting in acquiring funds, keeping them excluded from major passive
    benchmarks (S&P 500, Russell 2000) unless legislative exemptions pass.
- **Tax-Wrapper Mismatch Checks**:
  - Assets generating **Return of Capital (ROC)** or **K-1 UBTI** behave completely differently in
    Taxable brokerage accounts vs. IRAs/401(k)s.
  - Assets generating **100% non-qualified ordinary income** face severe drag for high-W-2 taxable
    investors but zero current drag inside Traditional 401(k) / Roth IRA shells.

---

## 3. Business-Model & Valuation First-Principles Tests
1. **Financial / Lending Entities (BDCs, Banks, Insurers) — P/B Valuation Anchor**:
   For high-payout lenders with near-zero retained earnings growth ($g \approx 0$), test fair value
   using:
   $$\text{Fair } P/B \approx \frac{\text{Sustainable Economic ROE (NII ROE} - \text{Full-Cycle Credit Loss)}}{\text{Required Cost of Equity } K_e}$$
   - For floating-rate lenders, lower policy rates mechanically reduce NII and justify lower
     distributions and a lower fair P/B. Never judge a floating-rate lender solely by a dividend cut;
     always audit **quarterly NAV per share trajectory** and **non-accrual rates (at fair value and
     at cost)** from SEC 10-Q/10-K filings.
   - Check internal vs. external fee drag (management fee + incentive fee hurdle/lookback) and
     whether `P/B < 1.0x` restricts dilutive issuance and enables accretive share buybacks.
2. **Physical Infrastructure & Energy — Molecule-Level Electrification Test**:
   Never lump energy infrastructure into a single "oil" bucket. Pull segment EBITDA / gross operating
   margin splits from the latest Form 10-K and stress-test each physical molecule separately:
   - *Crude / Refined gasoline*: long-term EV headwind (check MVC take-or-pay contracts, export access);
   - *NGLs (ethane/propane/butane)*: petrochemical/plastics feedstock (also check second-order
     associated-gas supply dependence on shale oil drilling);
   - *Natural gas*: electrification / AI power generation / LNG export beneficiary;
   - *Regulated electric utilities / nuclear*: direct electrification tollbooth.
3. **Dry Powder & Rebalancing Test (`optimize_two_bucket.py`)**:
   Before holding 20%–30% permanent dead cash waiting for `-25%/-30%` crashes, backtest **opportunity
   cost (cash drag)** over 20+ years against:
   - Keeping a dedicated 6–12 month living-expense T-bill buffer (`SGOV`/`SHY`);
   - Holding crisis-resilient compounders (e.g., disciplined P&C insurers with non-runnable float, or
     gold) as productive ballast;
   - **Cash-Flow Rebalancing**: disabling per-ticker DRIP and directing quarterly dividends into
     whichever target sleeve is cheapest / most underweight (zero capital-gains tax trigger).

---

## 4. Two-Bucket Optimization Formulation (`optimize_two_bucket.py`)
Given total wealth $W$, annual spending requirement $D$, and an Attack Bucket compounding at $R_{\text{atk}}$:
- **Naive (Misaligned) Objective**: Maximize isolated Income-Base Sharpe $\max_w \frac{\mu(w)-r_f}{\sigma(w)}$.
  This often over-allocates to low-yield assets, inflating required Income Base $W_{\text{inc}} = D/y(w)$
  and starving the Attack Bucket $W_{\text{atk}} = W - W_{\text{inc}}$.
- **Aligned Two-Bucket Objective**:
  $$\min_w \; W_{\text{inc}} = \frac{D}{y_{\text{after-tax}}(w)} \quad \text{s.t.}$$
  1. Crisis dividend retention: $\min_{\text{stress}} \frac{\text{Div}_{\text{stress}}(w)}{\text{Div}_0(w)} \ge \text{floor}_{\min}$
  2. Real principal preservation: $\sum_i w_i \, g_i^{\text{post-div price}} \ge g_{\min}$
  3. Diversification bounds: $w_{\min} \le W_{\text{segment}} \le w_{\max}$
- Always test sensitivity across **multiple historical windows** (short live window, post-structural-reform
  window, and multi-decade stress window) and inspect **combined two-bucket ending wealth**.
