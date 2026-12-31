# 上手教学与实战 Demo 指南（Tutorial & Live Demo）

本教程带你从零在本地跑起 `quant-research`，并通过 **5 个循序渐进的实战 Demo**，完整掌握多资产财富管理工作台（Track 1）、独立单标的 Playground、一键调仓安全演练，以及市场微结构研究框架（Track 2）。

---

## 零、3 分钟环境安装与启动

### 环境要求
- **Python 3.11+**（推荐 3.12）
- **Node.js 18+** & `npm`（仅首次构建前端静态页面需要）
- 可访问互联网以拉取免费公开行情与官方财报（`yfinance`、`FRED`、`SEC EDGAR`）

### 安装步骤

```bash
# 1. 克隆仓库并进入目录
git clone https://github.com/Dongyu-Jia/quant-research.git
cd quant-research

# 2. 创建并激活 Track 1 独立 Python 虚拟环境
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r wealth_management/requirements.txt

# 3. 准备环境变量（切勿将真实 .env 提交到 Git）
cp .env.example .env
```

打开 `.env`，**只需要改一行即可免费跑通全部核心功能**：
```dotenv
# SEC EDGAR 官方规定必须附带可识别的联系邮箱，否则会被限流
SEC_USER_AGENT=QuantResearchTrack1/1.0 (contact: your-email@example.com)
```
> 其余 `GEMINI_API_KEY`、`OPENAI_API_KEY`、`ALPACA_*`、`IBKR_*` 均完全可选，留空不影响行情、估值、回测与 Playground。

```bash
# 4. 编译前端 React 界面
(cd wealth_management/ui && npm ci && npm run build)

# 5. 启动工作台（默认端口 8501）
./scripts/run_wealth_ui.sh
```

看到 `Uvicorn running on http://127.0.0.1:8501` 后，在浏览器打开 **`http://127.0.0.1:8501`**。

---

## Demo 1：构建并严格回测你的第一个多资产量化组合（模块 1 → 5）

本 Demo 演示如何用「1→5 同源策略管理」跑通一个 **零未来函数、可审计** 的组合。

### 步骤 1：选择标的池（`1. 标的池 & 历史协方差`）
- 左侧顶部 **策略管理** 可新建、保存或切换不同策略配置（模块 1→5 始终作用于当前选中的同一策略）。
- 可以一键载入内置预设（如「核心成长 + 黄金 + 高息现金流池 (14 标的)」、「全天候 ETF + 科技龙头」），也可以在输入框手动添加任意美股股票/ETF（上限 20 只，防止样本协方差维度灾难）。
- 页面会自动呈现各标的的历史年化收益、波动率与相关性热力图。

### 步骤 2：配置波动率与去噪协方差（`2. 波动率与协方差去噪`）
- 推荐默认保持 **波动率：`EWMA / 保守融合`** + **协方差：`多周期加权 + Ledoit-Wolf 收缩`**（也可切到 `RMT 马尔琴科-帕斯图尔去噪` 对比特征值截断前后的矩阵条件数改善）。

### 步骤 3：配置六源预期收益率 $\mu$ 并审计准度（`3. 预期收益 μ 引擎`）

![六源预期收益率引擎 Demo](images/demo_expected_returns.png)

1. 在 **`3.0 六源年度 μ 配置`** 中，点击 **`一键全链路对齐 (A–C)`**（例如 `B. 公式反推 50%` + `C. 基本面估值 50%`），此时所有数据源都具备严格 Point-in-Time 历史数据，且 **LLM 权重为 0% 时完全不消耗 Token**。
2. 展开表格左侧任意标的的箭头，可以看到：
   - **盈利变化 × 情绪估值倍数** 三情景拆解表，以及 **股价资本利得** 与 **TTM 现金分红** 的独立拆分；
   - 该标的的 **历史股价、历史 EPS / FCF 增速、历史 P/E 与 P/FCF 倍数曲线**（点击切换 `P/FCF`、`P/E` 或 `50/50 融合`）。
3. 切到顶部子标签 **`3.1 μ 预测准度审计 (Rank IC · RMSE · R²)`**：
   - 查看每个数据源在过去 10 年历史滚动样本外对未来 1 年真实收益的 **Rank IC**（排序相关性，越接近 +1 越强，通常 `> +0.05` 即有统计意义）、**截面 RMSE**（越小越好）与 **截面 OOS $R^2$**（是否优于猜均值），用真实数据决定给谁分配权重，而不是凭感觉。

### 步骤 4：设置求解器与实盘约束（`4. 凯利 / 无杠杆求解器`）
- 选择模式：**无杠杆有效前沿（默认推荐）** / **半凯利** / **全凯利** / **风险平价**。
- 可开启真实财富管理限制器：如单股上限 `25%`、单行业上限 `40%`、最少持有 `5` 只标的、最少覆盖 `3` 个行业、是否允许保留现金。

### 步骤 5：运行同策略历史回测（`5. 同策略历史回测`）

![严格防穿越历史回测 Demo](images/demo_backtest.png)

- 顶部自动锁定模块 1→4 的同一套策略参数，点击运行 5 年或 10 年 Walk-Forward 回测。
- **核心核对点**：
  - 对比 **当前量化策略（扣费后）** 与 **经典 60/40**、**标的池等权**、**SPY**、**QQQ** 的 CAGR、夏普比率、最大回撤、卡玛比率与年化换手；
  - 在下方 **历史动态持仓演变** 中点击任意历史调仓日（或点击「仅看调仓日」按钮），即可查看该日期的精确目标持仓快照，并验证最后一期目标权重与模块 4 求解器 100% 吻合。

---

## Demo 2：用独立 `Playground` 深度拆解单个标的（以 `QQQ` 为例）

在左侧边栏底部点击 **`Playground 单标的研究`**（紫罗兰色独立模块，无论怎么调参数都**绝对不会修改**你的 1→6 组合策略）。

![Playground 单标的趋势与估值百分位 Demo](images/demo_playground_chart.png)

### 看懂这张核心叠加图
以默认标的 **`QQQ`**（10 年窗口、5 年滚动因果趋势线、近 10 年估值分位）为例：
1. **价格与趋势通道（左轴，Log 对数坐标）**：
   - 黑色实线为 `QQQ` 含息复权价；橙色虚线为**严格因果 5 年滚动对数趋势线**（每一天只用当时过去 5 年拟合，零穿越）；
   - 灰紫虚线为 **±2σ 波动率上下檐** 与 **±3σ 极端轨**（可在顶部切换趋势残差、EWMA 动态波动或 200 日布林通道，并自定义波动窗口天数）。
2. **估值与趋势百分位（右轴，0%–100%）**：
   - 橙色细线 = **趋势内百分位**（当前价格落在过去 5 年波动通道的几分位）；
   - 紫色实线 = **指数 P/E 历史百分位**；
   - 绿色实线 = **ETF 穿透 P/FCF 历史百分位**（穿透 `QQQ` 前十大成分股 SEC 滚动 TTM 财报计算现金流转化率）。
   - **实战亮点**：注意 2024–2026 年绿色 `P/FCF` 百分位（`P75`, `58.7x`）显著高于紫色 `P/E` 百分位（`P36`, `24.9x`），卡片自动标出 **`⚠ CapEx/现金流背离`**——一眼识别科技巨头大规模 AI 资本开支对自由现金流的吞噬。
3. **分位带涨幅贡献 & 阈值突破事件研究**（页面中段）：
   - 自动统计 `P0–P20` 至 `P80–P100` 五个区间各自贡献了多少几何累计涨幅；
   - 任意选择指标（趋势分位 / P/E / P/FCF）与阈值（如 **跌破 `≤ P20`** 或 **超过 `≥ P80`**），**0 毫秒前端即时计算**触发后 **30 天 / 90 天 / 1 年** 的平均收益、**年化收益 vs 窗口平均年化比值**、**期间最高收益（MFE）** 与最大浮亏（MAE），并在主图上标出每一次历史触发星标。

---

## Demo 3：在 Playground 对比 6 套因果单标的策略 & 追踪活跃事件账本

在 `Playground 单标的研究` 页面继续向下滚动，进入 **`多策略对比实验`** 面板：

![Playground 多策略对比与实时事件账本 Demo](images/demo_playground_lab.png)

你可以直接在 `QQQ`、`SPY`、`NVDA`、`GLD`、`MSFT`、`SCHD` 等任意标的上实时切换开关并观察 6 套策略的净值曲线与仓位演变：
- **`0. 100% 买入持有`**：含息总回报基准。
- **`1A. SMA200 日频`** & **`1B. SMA200 ±1% 缓冲带`**：验证加了 ±1% 滞后缓冲后，如何把 10 年交易次数从 43 次砍到 19 次，同时把最大回撤从 `-35.1%` 压到 `-22.0%`。
- **`2. 30D/90D/1Y 事件账本`**：观察单向锁定状态机如何实时审计历史票据——勾选/取消 **「启用已兑现 (Price-In)」** 与 **「启用已证伪 (Falsified)」** 复选框，立刻做消融对比。
- **`3. 融合：SMA200 缓冲 + 事件账本`**：牛市靠事件账本在 `≥ P80` 过热时平滑降至 55%–65%，熊市靠 `SMA200 ±1%` 断路空仓吃 FRED 3M 美债；可在顶部切换 **策略仓位上限（`100% 无杠杆` vs `130%/140% 公平仓位`）**。
- **`4. 单事件覆盖`**：测试“只看当前最新事件、后事件直接覆盖前事件”的超时/中值止盈规则，一键对比「纯覆盖」与「冷静 42/63 天恢复常持」。
- **底部「实时活跃事件账本」**：逐条展示每一张票据的开单日、开单价、历史校准目标、实测已走幅度与结案原因（`活跃中` / `已兑现` / `已证伪` / `已到期`）。

---

## Demo 4：一键模拟调仓与实盘安全对接（`6. 一键实盘执行`）

1. **零风险先用 `PaperSim` 跑通闭环**：
   - 进入 **`6. 一键实盘执行`**，选择内置 **`PaperSim 本地模拟账户`**（默认 `$100,000` 虚拟资金）；
   - 点击 **生成先卖后买调仓单**，系统会自动对比当前持仓与模块 4 最优目标权重，忽略微小漂移（可调最小变动阈值与最小成交额），并强制**先卖出超配资产回笼现金，再买入低配资产**；
   - 先用默认的 **Dry-Run 预演** 检查订单明细，再确认执行模拟成交，底部审计日志完整落盘。
2. **连接 Interactive Brokers（IBKR）或 Alpaca**：
   - 完整配置步骤与云端 Docker 内网隔离方案见 [`docs/03_cloud_deployment_and_ibkr.md`](docs/03_cloud_deployment_and_ibkr.md)。
   - **安全互锁**：针对 IBKR 实盘端口（`4001 / 7496`），除非显式关闭 `dry_run` 且通过二次确认，否则 API 服务端会直接返回 `403` 拦截真单发送。

---

## Demo 5：Track 2 市场微结构研究命令行体验（独立隔离）

Track 2 拥有完全独立的虚拟环境与密钥配置，与 Track 1 零耦合：

```bash
# 1. 创建 Track 2 独立虚拟环境
python3 -m venv microstructure/.venv
microstructure/.venv/bin/pip install -r microstructure/requirements.txt

# 2. 复制 Track 2 环境变量模板（含 Databento 美元预算硬上限）
cp microstructure/.env.example microstructure/.env

# 3. 运行隔离性与防穿越单元测试（完全免费，$0.00）
PYTHONPATH=. microstructure/.venv/bin/pytest -v microstructure/tests/

# 4. 运行免费 US CFTC 合规预测市场 Kalshi 实时盘口扫描器（$0.00）
PYTHONPATH=. microstructure/.venv/bin/python -m microstructure.signals.kalshi_arb

# 5. 若配置了 DATABENTO_API_KEY，先做 $0.00 免费费用预估（绝不扣费）
PYTHONPATH=. microstructure/.venv/bin/python -m microstructure.data.download_bundle --dry-run
```

---

## 常见问题与排雷（FAQ）

1. **为什么首次加载某只新标的需要 5–15 秒，之后就秒开？**
   - 首次请求会并行拉取该标的近 15–20 年行情、FRED 美债利率及 SEC EDGAR 官方 XBRL 财报（ETF 还会穿透前十大持仓），并在本地 `wealth_management/data/cache/` 自动落盘 Parquet 缓存（行情 6 小时、SEC 财报 7 天），后续切换参数几乎瞬间响应。
2. **如何防止意外把 API Key 上传到 GitHub？**
   - 永远只把真实密钥写在 `.env` 和 `microstructure/.env` 中，绝不修改 `.env.example` 填入真 Key；提交前可运行 `git status` 确认不包含任何 `.env`、`*.parquet`、`*.jsonl` 文件。
3. **LLM 新闻估值会偷偷烧我的 API 额度吗？**
   - 不会。默认配置下 `E. LLM 新闻` 权重为 `0%`，服务端代码层面保证权重 `<= 0` 时直接跳过 LLM 调用（已有单元测试 `test_zero_llm_weight_never_invokes_llm_or_burns_tokens` 持续守护）。
4. **如何二次开发或新增自己的策略？**
   - Track 1 后端核心模型集中在 `wealth_management/models/`（`risk.py`、`expected_returns.py`、`optimizer.py`、`playground.py`）；修改后运行 `.venv/bin/python -m pytest -v wealth_management/tests/` 验证所有防穿越测试全部通过即可。
