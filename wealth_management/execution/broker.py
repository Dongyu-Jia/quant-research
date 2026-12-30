"""Broker adapters: Local PaperSim, Interactive Brokers (ib_async), and Alpaca REST API."""

from __future__ import annotations

import json
import math
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Any

import httpx

from wealth_management.config import CACHE_DIR
from wealth_management.data.fundamentals import fetch_snapshots_batch

SIM_STATE_PATH = CACHE_DIR / "paper_sim_account.json"
AUDIT_LOG_PATH = CACHE_DIR / "execution_audit.jsonl"

IBKR_LIVE_PORTS = {4001, 7496}


@dataclass
class PositionItem:
    ticker: str
    qty: float
    avg_cost: float
    market_price: float
    market_value: float
    current_weight: float = 0.0


@dataclass
class AccountSnapshot:
    broker: str
    mode: str  # SIM | PAPER | LIVE
    account_id: str
    connected: bool
    currency: str
    net_liquidation: float
    cash: float
    buying_power: float
    positions: list[PositionItem]
    note: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "broker": self.broker,
            "mode": self.mode,
            "account_id": self.account_id,
            "connected": self.connected,
            "currency": self.currency,
            "net_liquidation": round(self.net_liquidation, 2),
            "cash": round(self.cash, 2),
            "buying_power": round(self.buying_power, 2),
            "positions": [
                {
                    **asdict(p),
                    "qty": round(p.qty, 4),
                    "avg_cost": round(p.avg_cost, 2),
                    "market_price": round(p.market_price, 2),
                    "market_value": round(p.market_value, 2),
                    "current_weight": round(p.current_weight, 5),
                }
                for p in self.positions
            ],
            "note": self.note,
        }


def append_audit_log(record: dict[str, Any]) -> None:
    record_with_ts = {"timestamp": time.strftime("%Y-%m-%d %H:%M:%S"), **record}
    with AUDIT_LOG_PATH.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(record_with_ts, ensure_ascii=False) + "\n")


def read_audit_log(limit: int = 30) -> list[dict[str, Any]]:
    if not AUDIT_LOG_PATH.exists():
        return []
    lines = AUDIT_LOG_PATH.read_text(encoding="utf-8").strip().splitlines()
    out = []
    for line in reversed(lines[-limit:]):
        try:
            out.append(json.loads(line))
        except Exception:
            continue
    return out


class BrokerAdapter(ABC):
    @abstractmethod
    def get_account_snapshot(self, reference_prices: dict[str, float] | None = None) -> AccountSnapshot:
        ...

    @abstractmethod
    def execute_orders(
        self,
        orders: list[dict[str, Any]],
        dry_run: bool = True,
        confirm_live: bool = False,
    ) -> dict[str, Any]:
        ...


# ---------------------------------------------------------------------------
# 1. Local Paper Simulation Broker (works out of the box for full E2E dry-run)
# ---------------------------------------------------------------------------

class PaperSimBroker(BrokerAdapter):
    """Persistent local paper account using live yfinance prices and realistic IBKR Pro tiered commissions."""

    def __init__(self, initial_cash: float = 100_000.0, state_path: Path | None = None):
        self.initial_cash = float(initial_cash)
        self._state_path = state_path

    @property
    def state_path(self) -> Path:
        return self._state_path if self._state_path is not None else SIM_STATE_PATH

    def _load(self) -> dict[str, Any]:
        if self.state_path.exists():
            try:
                return json.loads(self.state_path.read_text(encoding="utf-8"))
            except Exception:
                pass
        state = {
            "account_id": "PAPER-SIM-001",
            "cash": self.initial_cash,
            "positions": {},  # ticker -> {qty, avg_cost}
            "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        }
        self._save(state)
        return state

    def _save(self, state: dict[str, Any]) -> None:
        state["updated_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
        self.state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")

    def reset(self, cash: float = 100_000.0) -> dict[str, Any]:
        state = {
            "account_id": "PAPER-SIM-001",
            "cash": float(cash),
            "positions": {},
            "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        }
        self._save(state)
        return self.get_account_snapshot().to_dict()

    def get_account_snapshot(self, reference_prices: dict[str, float] | None = None) -> AccountSnapshot:
        state = self._load()
        raw_pos: dict[str, dict[str, float]] = state.get("positions", {})
        tickers = list(raw_pos.keys())
        prices = dict(reference_prices or {})
        missing = [t for t in tickers if t not in prices or not prices[t]]
        if missing:
            snaps = fetch_snapshots_batch(missing)
            for t in missing:
                p = snaps.get(t, {}).get("price")
                if p:
                    prices[t] = float(p)

        pos_items: list[PositionItem] = []
        total_mv = 0.0
        for sym, info in raw_pos.items():
            qty = float(info.get("qty", 0.0))
            if abs(qty) < 1e-6:
                continue
            avg_c = float(info.get("avg_cost", 0.0))
            mkt_p = float(prices.get(sym) or avg_c or 0.0)
            mv = qty * mkt_p
            total_mv += mv
            pos_items.append(PositionItem(sym, qty, avg_c, mkt_p, mv))

        cash = float(state.get("cash", 0.0))
        net_liq = cash + total_mv
        for item in pos_items:
            item.current_weight = item.market_value / net_liq if net_liq > 0 else 0.0

        return AccountSnapshot(
            broker="paper_sim",
            mode="SIM",
            account_id=state.get("account_id", "PAPER-SIM-001"),
            connected=True,
            currency="USD",
            net_liquidation=net_liq,
            cash=cash,
            buying_power=max(cash, 0.0),
            positions=sorted(pos_items, key=lambda x: x.market_value, reverse=True),
            note="本地内置模拟盘（使用实时市场价与 IBKR Pro 分层费率 $0.0035/股，最低 $0.35）",
        )

    def execute_orders(
        self,
        orders: list[dict[str, Any]],
        dry_run: bool = True,
        confirm_live: bool = False,
    ) -> dict[str, Any]:
        state = self._load()
        cash = float(state["cash"])
        positions: dict[str, dict[str, float]] = {k: dict(v) for k, v in state.get("positions", {}).items()}
        fills = []
        total_comm = 0.0

        for o in orders:
            sym = str(o["ticker"]).upper()
            side = str(o["side"]).upper()
            qty = float(o["qty"])
            px = float(o["limit_price"] or o["ref_price"])
            if qty <= 0 or px <= 0:
                continue
            comm = max(0.35, min(qty * 0.0035, qty * px * 0.005))
            notional = qty * px

            if not dry_run:
                cur = positions.get(sym, {"qty": 0.0, "avg_cost": px})
                if side == "SELL":
                    sell_qty = min(qty, cur["qty"]) if cur["qty"] > 0 else qty
                    cash += sell_qty * px - comm
                    rem = cur["qty"] - sell_qty
                    if abs(rem) < 1e-6:
                        positions.pop(sym, None)
                    else:
                        positions[sym] = {"qty": rem, "avg_cost": cur["avg_cost"]}
                else:  # BUY
                    cash -= notional + comm
                    new_qty = cur["qty"] + qty
                    new_avg = (cur["qty"] * cur["avg_cost"] + notional) / max(new_qty, 1e-9)
                    positions[sym] = {"qty": new_qty, "avg_cost": new_avg}

            total_comm += comm
            fills.append(
                {
                    "ticker": sym,
                    "side": side,
                    "qty": qty,
                    "order_type": o.get("order_type", "LIMIT"),
                    "price": round(px, 2),
                    "notional": round(notional, 2),
                    "commission": round(comm, 2),
                    "status": "DRY_RUN_OK" if dry_run else "FILLED_SIM",
                }
            )

        if not dry_run and fills:
            state["cash"] = round(cash, 2)
            state["positions"] = positions
            self._save(state)

        result = {
            "broker": "paper_sim",
            "mode": "DRY_RUN" if dry_run else "SIM",
            "submitted_count": len(fills),
            "total_commission": round(total_comm, 2),
            "fills": fills,
            "account_after": self.get_account_snapshot().to_dict(),
        }
        append_audit_log(
            {
                "broker": "paper_sim",
                "mode": result["mode"],
                "submitted_count": len(fills),
                "total_commission": result["total_commission"],
                "orders": fills,
            }
        )
        return result


# ---------------------------------------------------------------------------
# 2. Interactive Brokers Adapter (via official `ib_async` SDK -> TWS / IB Gateway)
# ---------------------------------------------------------------------------

class IBKRBroker(BrokerAdapter):
    """Connects to IBKR TWS or headless IB Gateway using `ib_async`."""

    def __init__(
        self,
        host: str = "127.0.0.1",
        port: int = 4002,  # 4002=IB Gateway Paper, 7497=TWS Paper, 4001=Gateway Live, 7496=TWS Live
        client_id: int = 11,
        account: str | None = None,
        timeout: float = 6.0,
    ):
        self.host = host
        self.port = int(port)
        self.client_id = int(client_id)
        self.account = (account or "").strip() or None
        self.timeout = float(timeout)
        self.is_live_port = self.port in IBKR_LIVE_PORTS

    def _connect(self):
        import asyncio
        from ib_async import IB

        # FastAPI sync endpoints run in worker threads without an active asyncio loop
        try:
            asyncio.get_event_loop()
        except RuntimeError:
            asyncio.set_event_loop(asyncio.new_event_loop())

        ib = IB()
        ib.connect(self.host, self.port, clientId=self.client_id, timeout=self.timeout, readonly=False)
        return ib

    def get_account_snapshot(self, reference_prices: dict[str, float] | None = None) -> AccountSnapshot:
        ib = self._connect()
        try:
            accounts = ib.managedAccounts()
            acct = self.account or (accounts[0] if accounts else "UNKNOWN")
            summary = ib.accountSummary(acct)
            vals: dict[str, float] = {}
            currency = "USD"
            for row in summary:
                if row.tag in {"NetLiquidation", "TotalCashValue", "BuyingPower"}:
                    try:
                        vals[row.tag] = float(row.value)
                        if row.currency:
                            currency = row.currency
                    except Exception:
                        pass

            net_liq = vals.get("NetLiquidation", 0.0)
            cash = vals.get("TotalCashValue", 0.0)
            bp = vals.get("BuyingPower", cash)

            portfolio = ib.portfolio(acct)
            pos_items: list[PositionItem] = []
            for p in portfolio:
                if abs(p.position) < 1e-6:
                    continue
                sym = str(p.contract.symbol).upper()
                mv = float(p.marketValue)
                pos_items.append(
                    PositionItem(
                        ticker=sym,
                        qty=float(p.position),
                        avg_cost=float(p.averageCost),
                        market_price=float(p.marketPrice),
                        market_value=mv,
                        current_weight=(mv / net_liq) if net_liq > 0 else 0.0,
                    )
                )

            mode = "LIVE" if (self.is_live_port or not acct.startswith("D")) else "PAPER"
            return AccountSnapshot(
                broker="ibkr",
                mode=mode,
                account_id=acct,
                connected=True,
                currency=currency,
                net_liquidation=net_liq,
                cash=cash,
                buying_power=bp,
                positions=sorted(pos_items, key=lambda x: x.market_value, reverse=True),
                note=f"已直连 IBKR ({self.host}:{self.port}) · 账户 {acct}",
            )
        finally:
            ib.disconnect()

    def execute_orders(
        self,
        orders: list[dict[str, Any]],
        dry_run: bool = True,
        confirm_live: bool = False,
    ) -> dict[str, Any]:
        if self.is_live_port and not dry_run and not confirm_live:
            raise PermissionError(
                f"安全拦截：端口 {self.port} 为 IBKR 实盘端口，必须显式勾选二次实盘确认 (confirm_live=true) 才允许发送真实订单。"
            )

        from ib_async import LimitOrder, MarketOrder, Order, Stock

        ib = self._connect()
        try:
            accounts = ib.managedAccounts()
            acct = self.account or (accounts[0] if accounts else "")
            if not dry_run and acct and not acct.startswith("D") and not confirm_live:
                raise PermissionError(
                    f"安全拦截：检测到实盘账户 {acct}（非 Paper D 开头账户），必须显式二次确认才可下单。"
                )

            fills = []
            for o in orders:
                sym = str(o["ticker"]).upper()
                side = str(o["side"]).upper()
                qty = int(math.floor(float(o["qty"])))
                if qty <= 0:
                    continue
                order_type = str(o.get("order_type", "LIMIT")).upper()
                lmt_price = round(float(o.get("limit_price") or o.get("ref_price")), 2)

                contract = Stock(sym, "SMART", "USD")
                ib.qualifyContracts(contract)

                if order_type == "MARKET":
                    ib_order = MarketOrder(side, qty)
                elif order_type == "MOC":
                    ib_order = Order(action=side, totalQuantity=qty, orderType="MOC")
                elif order_type == "MIDPRICE":
                    ib_order = Order(action=side, totalQuantity=qty, orderType="MIDPRICE", lmtPrice=lmt_price)
                else:
                    ib_order = LimitOrder(side, qty, lmt_price)

                if acct:
                    ib_order.account = acct

                if dry_run:
                    # Use IBKR official What-If preview to check margin & estimated commission without sending live order
                    whatif = ib.whatIfOrder(contract, ib_order)
                    fills.append(
                        {
                            "ticker": sym,
                            "side": side,
                            "qty": qty,
                            "order_type": order_type,
                            "price": lmt_price,
                            "notional": round(qty * lmt_price, 2),
                            "commission": round(float(getattr(whatif, "commission", 0.0) or 0.0), 2),
                            "status": "IBKR_WHATIF_OK",
                        }
                    )
                else:
                    trade = ib.placeOrder(contract, ib_order)
                    ib.sleep(0.4)
                    fills.append(
                        {
                            "ticker": sym,
                            "side": side,
                            "qty": qty,
                            "order_type": order_type,
                            "price": lmt_price,
                            "notional": round(qty * lmt_price, 2),
                            "order_id": trade.order.orderId,
                            "status": trade.orderStatus.status,
                        }
                    )

            mode = "DRY_RUN" if dry_run else ("LIVE" if self.is_live_port else "PAPER")
            append_audit_log(
                {
                    "broker": "ibkr",
                    "host": f"{self.host}:{self.port}",
                    "account": acct,
                    "mode": mode,
                    "submitted_count": len(fills),
                    "orders": fills,
                }
            )
            return {
                "broker": "ibkr",
                "mode": mode,
                "account_id": acct,
                "submitted_count": len(fills),
                "fills": fills,
            }
        finally:
            ib.disconnect()


# ---------------------------------------------------------------------------
# 3. Alpaca REST Broker (Cloud-native headless US broker — zero Gateway ops)
# ---------------------------------------------------------------------------

class AlpacaBroker(BrokerAdapter):
    """Cloud-native US equities/ETF execution via Alpaca Trading REST API v2."""

    def __init__(self, api_key: str, api_secret: str, paper: bool = True):
        if not api_key or not api_secret:
            raise ValueError("需要提供 Alpaca API Key 和 API Secret。")
        self.paper = bool(paper)
        self.base_url = "https://paper-api.alpaca.markets" if self.paper else "https://api.alpaca.markets"
        self.headers = {
            "APCA-API-KEY-ID": api_key.strip(),
            "APCA-API-SECRET-KEY": api_secret.strip(),
            "Content-Type": "application/json",
        }

    def get_account_snapshot(self, reference_prices: dict[str, float] | None = None) -> AccountSnapshot:
        with httpx.Client(base_url=self.base_url, headers=self.headers, timeout=10.0) as client:
            r_acc = client.get("/v2/account")
            r_acc.raise_for_status()
            acc = r_acc.json()
            r_pos = client.get("/v2/positions")
            r_pos.raise_for_status()
            raw_pos = r_pos.json()

        net_liq = float(acc.get("equity", 0.0))
        cash = float(acc.get("cash", 0.0))
        bp = float(acc.get("buying_power", cash))
        pos_items = []
        for p in raw_pos:
            mv = float(p.get("market_value", 0.0))
            pos_items.append(
                PositionItem(
                    ticker=str(p["symbol"]).upper(),
                    qty=float(p.get("qty", 0.0)),
                    avg_cost=float(p.get("avg_entry_price", 0.0)),
                    market_price=float(p.get("current_price", 0.0)),
                    market_value=mv,
                    current_weight=(mv / net_liq) if net_liq > 0 else 0.0,
                )
            )
        return AccountSnapshot(
            broker="alpaca",
            mode="PAPER" if self.paper else "LIVE",
            account_id=str(acc.get("account_number") or acc.get("id", "")),
            connected=True,
            currency=str(acc.get("currency") or "USD"),
            net_liquidation=net_liq,
            cash=cash,
            buying_power=bp,
            positions=sorted(pos_items, key=lambda x: x.market_value, reverse=True),
            note=f"已直连 Alpaca REST ({'Paper' if self.paper else 'LIVE'} · 云端免网关直连)",
        )

    def execute_orders(
        self,
        orders: list[dict[str, Any]],
        dry_run: bool = True,
        confirm_live: bool = False,
    ) -> dict[str, Any]:
        if not self.paper and not dry_run and not confirm_live:
            raise PermissionError("安全拦截：Alpaca Live 实盘必须勾选二次实盘确认 (confirm_live=true)。")

        fills = []
        with httpx.Client(base_url=self.base_url, headers=self.headers, timeout=10.0) as client:
            for o in orders:
                sym = str(o["ticker"]).upper()
                side = str(o["side"]).lower()
                qty = float(o["qty"])
                if qty <= 0:
                    continue
                order_type = str(o.get("order_type", "LIMIT")).upper()
                lmt_price = round(float(o.get("limit_price") or o.get("ref_price")), 2)

                if dry_run:
                    fills.append(
                        {
                            "ticker": sym,
                            "side": side.upper(),
                            "qty": qty,
                            "order_type": order_type,
                            "price": lmt_price,
                            "notional": round(qty * lmt_price, 2),
                            "status": "DRY_RUN_OK",
                        }
                    )
                    continue

                payload: dict[str, Any] = {
                    "symbol": sym,
                    "qty": str(qty),
                    "side": side,
                    "time_in_force": "cls" if order_type == "MOC" else "day",
                    "type": "market" if order_type in {"MARKET", "MOC"} else "limit",
                }
                if payload["type"] == "limit":
                    payload["limit_price"] = str(lmt_price)

                resp = client.post("/v2/orders", json=payload)
                resp.raise_for_status()
                data = resp.json()
                fills.append(
                    {
                        "ticker": sym,
                        "side": side.upper(),
                        "qty": qty,
                        "order_type": order_type,
                        "price": lmt_price,
                        "notional": round(qty * lmt_price, 2),
                        "order_id": data.get("id"),
                        "status": data.get("status", "accepted"),
                    }
                )

        mode = "DRY_RUN" if dry_run else ("PAPER" if self.paper else "LIVE")
        append_audit_log({"broker": "alpaca", "mode": mode, "submitted_count": len(fills), "orders": fills})
        return {"broker": "alpaca", "mode": mode, "submitted_count": len(fills), "fills": fills}
