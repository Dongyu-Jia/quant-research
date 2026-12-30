# 01. Quantitative Finance Foundations

## 1. Four Sources of Edge (Alpha & Risk Premia)
1. **Risk Premia**: Getting paid to absorb risks others want to offload (equity premium, VRP, carry, event failure).
2. **Liquidity Provision**: Getting paid for immediacy when urgent flow moves price away from fair value (market making, stat arb).
3. **Behavioral Biases & Institutional Constraints**: Exploiting structural rules, mandates, forced flows, and slow institutional rebalancing.
4. **Information & Speed**: Pricing fundamentals, alternative data, or order-flow microstructure faster/more accurately.

## 2. Core Portfolio & Sizing Equations
- **Continuous-time log growth rate**:
  $$g(f) = r + f(\mu_P - r) - \frac{1}{2}f^2\sigma_P^2$$
- **Full Kelly ($k=1$) & Half Kelly ($k=1/2$)**:
  - With risk-free borrowing/lending: uniquely maximized at the **Tangency Portfolio** $w^* = k\,\Sigma^{-1}(\mu - r\mathbf{1})$, achieving $g_{\text{Full}} = r + \frac{1}{2}S_T^2$ and $g_{\text{Half}} = r + \frac{3}{8}S_T^2$.
  - Under strict no-borrowing ($w^\top\mathbf{1} \le 1$): optimum shifts up-right along the Markowitz Efficient Frontier to $\frac{d\mu}{d\sigma} = \gamma\sigma$ ($\gamma=1$ for Full Kelly, $\gamma=2$ for Half Kelly).
- **Fundamental Law of Active Management**:
  $$\text{IR} \approx \text{IC} \times \sqrt{N}$$

## 3. Estimation & Execution Principles
- **Volatility ($\sigma$)**: EWMA ($\lambda = 0.94/0.97$), GARCH(1,1) / GJR-GARCH, Yang-Zhang OHLC, HAR-RV, blended with options IV.
- **Covariance ($\Sigma$)**: Separate fast $\sigma$ from slow correlation $R$ ($\Sigma = D_\sigma R D_\sigma$), apply Ledoit-Wolf shrinkage or HRP, stress-test with crisis correlation regimes.
- **Expected Return ($\mu$)**: Scenario fundamental decomposition (1–3Y), Grinold-Kahn signal scaling $\alpha_i = \text{IC}\cdot\sigma_i\cdot z_i$ (1Q), or Black-Litterman reverse optimization $\Pi = \gamma\Sigma w_{\text{mkt}}$.
- **Rebalancing**: Match signal horizon, trade back to no-trade band boundary (not center), apply L1 turnover penalty $c\|w - w_{\text{old}}\|_1$, and enforce daily volatility-spike circuit breakers.
