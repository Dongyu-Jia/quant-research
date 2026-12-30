# Track 1: Wealth Management Workbench (中长期量化财富管理工作台)

严格独立于轨道 2（市场微结构）的中长期资产配置、风险建模、五源基本面/大模型估值与无时间穿越回测系统。

## 一键启动

```bash
chmod +x scripts/run_wealth_ui.sh
./scripts/run_wealth_ui.sh
# 然后在浏览器打开 http://127.0.0.1:8501
```

## 六大核心模块

1. **标的池过滤器 (`wealth_management/data/universe.py`)**
   - 内置 4 套机构预设模板 + 36 只高流动性美股 ETF / 蓝筹个股候选池。
   - 支持按标的类型（ETF/个股）、资产大类、最小日均成交额、最小历史年限、最大波动率、正 FCF 规则筛选，以及手动添加任意美股/ETF Ticker（硬上限 ≤ 20 标的）。
   - **1.5 历史画像**：自动拉取 `yfinance` 复权全收益与 FRED `DGS3MO` 真实无风险利率，展示 CAGR、波动率、夏普、最大回撤、累计收益曲线及样本协方差/相关性热力图。
2. **投资组合求解器 (`wealth_management/models/optimizer.py`)**
   - 基于 `cvxpy` + `PyPortfolioOpt` 求解：
     - **严格无杠杆最优（默认）**：$0 \le w_i \le w_{\max},\; \sum w_i \le 1$（剩余资金留存无风险短债吃息，支持半凯利 $\gamma=2$ / 满凯利 $\gamma=1$ 切换）。
     - **半凯利 (Half-Kelly)** & **满凯利 (Full-Kelly)**（附总杠杆倍数与理论净值腰斩概率警示）。
     - 同台对比 **最大夏普切点 (Max Sharpe)**、**风险平价 (ERC)**、**层级风险平价 (HRP)**，并绘制交互式有效前沿 + 资本市场线 CML + 凯利等复利抛物线。
3. **波动率预测与去噪协方差 (`wealth_management/models/risk.py`)**
   - **波动率预测**：基于 `arch` 库提供 `GARCH(1,1)`、`GJR-GARCH(1,1,1)`、`EWMA (0.94/0.97)`、`Yang-Zhang OHLC` 以及默认的 **保守混合 Blend**。
   - **协方差去噪**：解耦结构 $\hat{\Sigma} = D_{\hat{\sigma}}\hat{R}_{\text{denoised}}D_{\hat{\sigma}}$，默认采用 **短期 EWMA + 长窗口 + 危机高波动日加权平均后执行 Ledoit-Wolf 收缩去噪**（可选 **Marchenko-Pastur RMT 随机矩阵特征值裁剪去噪**、OAS、ExpCov），并可视化特征值谱与条件数改善。
4. **五源预期收益 $\mu$ 引擎 (`wealth_management/models/expected_returns.py`)**
   - **4.1 公式反推 $\mu$**：`PyPortfolioOpt` Black-Litterman 逆优化先验 $\Pi = r_f + \gamma\Sigma w_{\text{prior}}$。
   - **4.2 FCF × 倍数三情景估值**：自动扣减 SBC 得真实 FCF，测算悲观/平均/乐观目标价与 Reverse DCF 5 年隐含增速。
   - **4.3 华尔街各大机构预测目标价**：`yfinance` 机构一致目标价（低/均/高）+ 近期投行评级动作明细。
   - **4.4 大语言模型新闻预测价格**：聚合 Yahoo Finance RSS + SEC EDGAR 最新公告，通过 `google-genai`（Gemini API）生成结构化悲观/中性/乐观目标价、情绪分与中文研报摘要（带 24h 本地缓存）。
   - **4.5 主观目标价**：UI 表格直接填写，留空自动跳过。
   - **缺失自动排除**：任一标的缺失某源时自动不计入，对其余有效源权重重新归一化至 100%（亦支持切换 `PyPortfolioOpt` Black-Litterman 贝叶斯融合）。
5. **严防时间穿越回测 (`wealth_management/portfolios/backtest.py`)**
   - 严格 Walk-Forward 滚动估计 + `T -> T+1` 执行滞后 + FRED 真实历史 3M 美债现金利率 + Davis-Norman 偏离带调回边界 + 日度 EWMA 急刹防抖保护。
   - **硬性隔离未来函数**：自动屏蔽 4.3/4.4/4.5 当期截面快照进入历史回测；支持 4.1 因果先验与 **SEC EDGAR 按 `filed` 公告发布日严格对齐的历史 FCF 混合**。
6. **一键实盘执行引擎 (`wealth_management/execution/`)**
   - 基于 `ib_async` 直连 **Interactive Brokers (TWS / 无头 IB Gateway)**，同时支持 **Alpaca REST API** 与开箱即用的 **本地模拟盘 (Paper Sim)**。
   - 自动比对账户真实持仓与求解器目标权重，生成严格**先卖后买**的调仓篮子，支持 IBKR `What-If` 预演、双重实盘防误触确认与不可篡改审计日志 (`execution_audit.jsonl`)。
7. **现代化前端工作台 (`wealth_management/ui/`) & 云平台托管部署**
   - React + TypeScript + Tailwind + Plotly.js，由 FastAPI 单端口统一托管；支持 `WM_ACCESS_PASSWORD` 云端访问保护。
   - 完整提供 [Dockerfile](../Dockerfile)、[docker-compose.yml](../docker-compose.yml)（内置 `ghcr.io/gnzsnz/ib-gateway:stable` 可选内网编排）与 [deploy_gcp_cloudrun.sh](../scripts/deploy_gcp_cloudrun.sh)，详见 [03_cloud_deployment_and_ibkr.md](../docs/03_cloud_deployment_and_ibkr.md)。

## 运行测试

```bash
.venv/bin/python -m pytest -v wealth_management/tests/
```
