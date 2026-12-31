# 03. 云平台托管部署与一键实盘接入指南 (IBKR / Alpaca)

本系统在架构上原生支持 **本地直连** 与 **云平台 7×24 托管部署**，并内置三层实盘安全护栏（默认 `DRY_RUN` 预演 → `PAPER` 模拟盘验证 → 显式勾选二次确认才解锁 `LIVE` 实盘，先卖后买队列 + 单笔风控 + 审计日志）。

---

## 一、两种推荐云托管方案

### 方案 A：云主机 Docker Compose + 私有内网 IB Gateway（最适合 IBKR 一键实盘）
适合部署在 **Google Compute Engine (e2-medium)** / **AWS EC2** / **DigitalOcean**（月成本约 \$15–\$25），一台私有云主机通过 Docker 内网直接跑 **工作台 + 无头 IB Gateway**：

1. 在云服务器安装 Docker & Docker Compose，克隆本仓库。
2. 复制 `.env.example` 为 `.env`，务必设置：
   - `WM_ACCESS_PASSWORD=<强密码>`（自动开启 HTTP Basic Auth 保护）
   - `GEMINI_API_KEY=<你的 Key>`
   - `TWS_USERID` / `TWS_PASSWORD` / `IBKR_TRADING_MODE=paper`（先用 Paper 跑通再切 `live`）
3. 一键启动双容器：
   ```bash
   docker compose --profile ibkr up -d --build
   ```
4. **安全铁律**：
   - `ib-gateway` 的 `4001/4002` 端口仅在 Docker 内部 `quant-private` 网络暴露，**绝不对公网开放**！
   - 前端建议配合 Caddy / Nginx / Cloudflare Tunnel 或 Tailscale VPN 启用 HTTPS 访问 `8501` 端口。
   - IBKR 强制 2FA（IB Key 手机推送），容器启动或每日自动重启时在手机 IBKR App 点一下批准即可保持登录。

### 方案 B：Google Cloud Run 全托管无服务器（0 运维 + 自带 HTTPS）
适合快速托管投研台，或配合 **Alpaca REST API** 实现零网关云端一键调仓：

1. 在本地 `.env` 中设置强密码 `WM_ACCESS_PASSWORD`（及 `GEMINI_API_KEY`、可选 `ALPACA_API_KEY`/`ALPACA_API_SECRET`）。
2. 一键部署到你的 GCP 项目（先设置 `GOOGLE_CLOUD_PROJECT=<YOUR_GCP_PROJECT_ID>`）：
   ```bash
   chmod +x scripts/deploy_gcp_cloudrun.sh
   ./scripts/deploy_gcp_cloudrun.sh
   ```
3. 部署完成后会获得专属 HTTPS 域名，打开后输入任意用户名 + 你设置的 `WM_ACCESS_PASSWORD` 即可全球安全访问！

*(注：若在 Cloud Run 托管工作台但仍想连 IBKR，需在另一台带固定 IP 的 VPC/GCE 实例跑 `ib-gateway` 并通过 GCP VPC Connector 内网连接；纯 IBKR 一键实盘推荐方案 A 最简单稳固。)*

---

## 二、本地直连 IBKR TWS / IB Gateway 配置步骤

1. 打开桌面版 **IBKR TWS** 或 **IB Gateway**，优先登录 **Paper Trading（模拟盘）**。
2. 进入 `Edit -> Global Configuration -> API -> Settings`：
   - 勾选 **Enable ActiveX and Socket Clients**；
   - 取消勾选 **Read-Only API**（若只需看持仓不下单则保持勾选）；
   - 确认端口：IB Gateway Paper 为 **`4002`**，TWS Paper 为 **`7497`**（实盘分别为 `4001` / `7496`）；
   - Trusted IPs 加入 `127.0.0.1`。
3. 在本工作台切到 **「6. 一键实盘执行」**：
   - 选择 **Interactive Brokers (`ib_async`)**，填入 `127.0.0.1` 与端口 `4002`；
   - 点击 **「连接并拉取持仓」** 读取真实账户净值与持仓；
   - 点击 **「生成先卖后买调仓单」**；
   - 先点 **「What-If 预演」**（调用 IBKR 官方 `whatIfOrder` 校验保证金与预估佣金，不发真单），确认无误后再点一键发送至模拟盘/实盘！
