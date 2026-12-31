# Quant Research · 双轨道开源量化投研与财富管理工作台

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB.svg)](pyproject.toml)
[![FastAPI + React](https://img.shields.io/badge/Stack-FastAPI%20%2B%20React%20%2B%20Plotly-059669.svg)](wealth_management/ui/)
[![Anti-Lookahead Verified](https://img.shields.io/badge/Backtest-Strict%20Point--in--Time-7C3AED.svg)](wealth_management/tests/test_track1_core.py)

一个坚持 **严格无未来函数（Strict Point-in-Time）**、**数学透明可审计** 与 **双轨道物理隔离** 的开源量化投研系统：

- **Track 1 — `wealth_management/`（中长期财富管理 & 单标的策略实验室）**
  - **零数据费起步**：完全基于免费官方/公开数据源（`yfinance`、`FRED`、SEC EDGAR XBRL `10-K/10-Q`、Yahoo Finance RSS）。
  - **1 → 6 完整闭环工作台**：标的池与历史协方差 → 去噪波动率与协方差矩阵（EWMA / GARCH / Ledoit-Wolf / RMT） → 六源预期收益率引擎（反推先验、5Y OLS、SEC 滚动 TTM 基本面估值与 ETF 穿透 P/FCF、机构目标价、LLM 新闻估值、主观目标价）+ **3.1 预测准度审计（Rank IC / RMSE / OOS $R^2$）** → 约束凸优化求解器（无杠杆前沿 / 半凯利 / 全凯利 / 风险平价） → 严格防穿越历史回测 → 一键调仓执行（PaperSim / IBKR `ib_async` / Alpaca）。
  - **独立 `Playground 单标的研究`**：单标的股价 + 滚动因果趋势线 + `±kσ / ±3σ` 波动上下檐 + 历史 P/E 与 ETF 穿透 P/FCF 百分位 + 阈值突破事件研究（30D / 90D / 1Y 年化收益与期间最高收益） + **6 策略因果实验室（SMA200 缓冲、30D/90D/1Y 单向锁定事件账本含「已兑现 / 已证伪」、融合策略、单事件覆盖）**。
- **Track 2 — `microstructure/`（市场微结构与高确定性套利研究）**
  - 与 Track 1 **100% 物理隔离**（独立虚拟环境、独立 `.env`、零跨模块导入、单元测试自动守护）。
  - 面向分钟级/尾盘集合竞价/波动率做市与期权 VRP 的实证检验框架，内置 **Databento 美元预算硬上限保护**、**真实 `bbo-1m` 买卖价差成本模型** 与 **SEC 8-K 精确到秒的逆向选择过滤**。

> **免责声明**：本项目仅用于量化研究、金融工程教学与回测方法论验证，不构成任何投资建议。实盘接入前请务必先使用内置 `PaperSim` 或券商 Paper 模拟盘完整验证。

---

## 界面实拍 Demo

### 1. 六源预期收益率引擎（反推 · SEC 滚动 TTM 估值 · 3.1 预测准度审计）
![六源预期收益率引擎](docs/images/demo_expected_returns.png)

### 2. 严格防穿越 Walk-Forward 历史回测（同源策略 vs QQQ / SPY / 60-40 / 等权）
![严格防穿越历史回测](docs/images/demo_backtest.png)

### 3. 独立 Playground：单标的趋势波动通道 + P/E & ETF 穿透 P/FCF 历史百分位
![Playground 单标的趋势与估值百分位](docs/images/demo_playground_chart.png)

### 4. Playground 多策略因果实验：SMA200 · 30D/90D/1Y 活跃事件账本（已兑现 / 已证伪）· 融合策略
![Playground 多策略对比与实时事件账本](docs/images/demo_playground_lab.png)

---

## 5 分钟快速启动（Track 1 财富管理工作台）

无需任何付费 API Key 即可跑通 95% 的全部功能（行情、FRED 真实无风险利率、SEC EDGAR 官方财报、ETF 穿透 P/FCF、回测、Playground 与 PaperSim 模拟盘）：

```bash
# 1. 克隆仓库
git clone https://github.com/Dongyu-Jia/quant-research.git
cd quant-research

# 2. 创建 Python 虚拟环境并安装 Track 1 依赖
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r wealth_management/requirements.txt

# 3. 初始化环境变量（.env 已被 .gitignore 严格忽略，切勿提交真实密钥）
cp .env.example .env
# 建议在 .env 中把 SEC_USER_AGENT 里的示例邮箱改成你的联系邮箱（SEC EDGAR 规范要求）

# 4. 构建前端静态页面（需 Node.js 18+）
(cd wealth_management/ui && npm ci && npm run build)

# 5. 一键启动工作台
./scripts/run_wealth_ui.sh
```

打开浏览器访问 **`http://127.0.0.1:8501`** 即可开始使用！

### Docker 一键部署（支持云服务器 + 可选内网 IB Gateway）

```bash
cp .env.example .env
# 云端公网部署务必在 .env 中设置 WM_ACCESS_PASSWORD=<强密码> 自动启用 Basic Auth
docker compose up -d --build
# 如需同时启动内网无头 IB Gateway（端口绝不暴露公网）：
# docker compose --profile ibkr up -d --build
```

---

## 完整教学与设计文档

我们把项目背后的数学原理、工程取舍以及实证中踩过的真实坑，全部整理成了开源教学文档：

| 文档 | 内容简介 |
|---|---|
| **[设计思路与量化理念 (`docs/DESIGN_PHILOSOPHY.md`)](docs/DESIGN_PHILOSOPHY.md)** | 为什么坚持双轨道物理隔离、零未来函数工程铁律、去噪协方差与多源 $\mu$ 的真实有效性、单标的事件账本状态机设计，以及跨资产「平等混战 MVO」vs「核心-卫星协方差」的诚实实证反思 |
| **[上手教学与完整 Demo (`docs/TUTORIAL_AND_DEMO.md`)](docs/TUTORIAL_AND_DEMO.md)** | 从安装启动到 5 个手把手实战 Demo（多资产组合构建、3.1 准度审计解读、Playground 单标的估值/事件分析、6 策略实验室、PaperSim/IBKR 安全演练与 Track 2 命令行） |
| **[量化金融核心公式速查 (`docs/01_quant_foundations.md`)](docs/01_quant_foundations.md)** | 连续时间对数增长、全凯利/半凯利与无杠杆有效前沿、主动管理基本定律与波动率/协方差建模 |
| **[双轨道数据架构与回测陷阱 (`docs/02_data_architecture.md`)](docs/02_data_architecture.md)** | 免费数据源与微结构数据源选型、幸存者偏差 / 未来函数 / IEX 局部成交量错觉 / 复权失真四大地雷 |
| **[云托管与 IBKR / Alpaca 接入 (`docs/03_cloud_deployment_and_ibkr.md`)](docs/03_cloud_deployment_and_ibkr.md)** | Docker Compose + 私有内网 IB Gateway、Google Cloud Run 托管与本地 TWS/Gateway 联调指南 |
| **[Track 2 微结构研究手册 (`microstructure/README.md`)](microstructure/README.md)** | 杠杆 ETF 尾盘流、Nasdaq NOII 集合竞价不平衡、波动率做市、期权 VRP 与 Kalshi 免费扫描器 |

---

## 仓库目录结构

```text
quant-research/
├── README.md                          # 项目总览与快速启动
├── LICENSE                            # MIT 开源协议
├── .env.example                       # Track 1 环境变量模板（真实 .env 已严格 gitignore）
├── Dockerfile / docker-compose.yml    # 多阶段生产镜像与私有内网 IB Gateway 编排
├── docs/
│   ├── DESIGN_PHILOSOPHY.md           # 设计思路、量化哲学与实证踩坑复盘
│   ├── TUTORIAL_AND_DEMO.md           # 零基础上手教程与 5 个实战 Demo
│   ├── 01_quant_foundations.md        # 核心量化公式笔记
│   ├── 02_data_architecture.md        # 双轨道数据分层与防坑指南
│   ├── 03_cloud_deployment_and_ibkr.md# 云端部署与实盘风控接入
│   └── images/                        # 界面实拍 Demo 截图
├── scripts/
│   ├── run_wealth_ui.sh               # 本地一键启动脚本
│   └── deploy_gcp_cloudrun.sh         # Google Cloud Run 部署脚本
├── wealth_management/                 # Track 1：中长期财富管理 + Playground 单标的研究
│   ├── api/                           # FastAPI 路由、Pydantic Schema、可选 Basic Auth 中间件
│   ├── data/                          # yfinance、FRED、SEC EDGAR、Yahoo RSS、标的池
│   ├── models/                        # 去噪协方差、六源 μ、准度审计、PIT 估值、凸优化、Playground
│   ├── portfolios/                    # 严格防穿越回测引擎、多策略持久化管理
│   ├── execution/                     # PaperSim / IBKR (ib_async) / Alpaca 先卖后买调仓引擎
│   ├── ui/                            # React + TypeScript + Tailwind + Plotly 交互式工作台
│   └── tests/                         # 20 项防穿越、求解器、估值与 API 安全单元测试
└── microstructure/                    # Track 2：物理隔离的市场微结构与套利研究
    ├── .env.example                   # Track 2 独立环境变量模板（含 Databento 美元预算硬上限）
    ├── data/                          # Databento 成本守护客户端、SEC 8-K 过滤、DuckDB 特征库
    ├── signals/                       # 杠杆 ETF 尾盘流、MOC 不平衡、波动率做市、VRP、Kalshi 等
    ├── backtest/                      # 真实价差/佣金/融券费回测框架
    └── tests/                         # 隔离性、复权一致性与防穿越单元测试
```

---

## 安全与测试验证

运行全部自动化测试（涵盖防未来函数不变性、SEC PIT 对齐、IBKR 实盘端口二次确认互锁、Cloud Auth 鉴权、Track 1/2 物理隔离）：

```bash
# Track 1 测试套件（20 passed）
.venv/bin/python -m pytest -v wealth_management/tests/

# Track 2 独立隔离与防穿越测试套件（8 passed，需先配置 microstructure/.venv）
PYTHONPATH=. microstructure/.venv/bin/pytest -v microstructure/tests/
```

### 密钥与实盘安全守则
- 所有真实密钥文件（`.env`、`microstructure/.env`）、本地缓存（`wealth_management/data/cache/`、`microstructure/data/raw/`）与审计日志均已在 `.gitignore` 中严格排除。
- 执行模块默认强制 `dry_run=True`，且针对 IBKR 实盘端口（`4001 / 7496`）内置强制确认互锁，防止误下真单。
- Track 2 所有付费 Databento 拉取前强制调用 `metadata.get_cost()` 预估费用，并受单次与累计美元硬上限保护。

## License

MIT License — see [LICENSE](LICENSE).
