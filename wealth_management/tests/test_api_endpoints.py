"""FastAPI endpoint integration tests using TestClient."""

from __future__ import annotations

from fastapi.testclient import TestClient

from wealth_management.api.server import app

client = TestClient(app)


def test_health_and_catalog():
    r_health = client.get("/api/health")
    assert r_health.status_code == 200
    body = r_health.json()
    assert body["status"] == "ok"
    assert body["max_universe_size"] == 20

    r_cat = client.get("/api/universe/catalog")
    assert r_cat.status_code == 200
    cat = r_cat.json()
    assert "core_hybrid" in cat["presets"]
    assert len(cat["catalog"]) >= 25


def test_universe_size_limit_enforced():
    too_many = [f"T{i}" for i in range(21)]
    r = client.post("/api/universe/overview", json={"tickers": too_many, "lookback_years": 3})
    assert r.status_code == 422  # Pydantic max_length=20 rejection


def test_spa_root_serves_html():
    r = client.get("/")
    assert r.status_code == 200
    assert "text/html" in r.headers.get("content-type", "")
    assert "复利方舟" in r.text

    # Unified single-port mount for Retirement Forever (`/retirement`)
    r_ret_h = client.get("/retirement/api/health")
    assert r_ret_h.status_code == 200
    assert r_ret_h.json()["status"] == "ok"
    r_ret_ui = client.get("/retirement/")
    assert r_ret_ui.status_code == 200
    assert "text/html" in r_ret_ui.headers.get("content-type", "")

    # Viral Mobile Passport route (`/mobile/`)
    r_mob = client.get("/mobile/")
    assert r_mob.status_code == 200
    assert "text/html" in r_mob.headers.get("content-type", "")
    assert "退休护照" in r_mob.text


def test_ibkr_live_port_interlock_blocks_unconfirmed_orders():
    r = client.post(
        "/api/execution/execute",
        json={
            "broker": "ibkr",
            "ibkr_host": "127.0.0.1",
            "ibkr_port": 4001,  # LIVE port
            "orders": [{"ticker": "SPY", "side": "BUY", "qty": 1, "order_type": "LIMIT", "limit_price": 500.0, "ref_price": 500.0}],
            "dry_run": False,
            "confirm_live": False,
        },
    )
    assert r.status_code == 403
    assert "安全拦截" in r.json()["detail"]


def test_cloud_basic_auth_middleware(monkeypatch):
    import base64

    monkeypatch.setenv("WM_ACCESS_PASSWORD", "test-secret-pw")
    # Health endpoint stays open for Cloud Run / Docker health probes
    assert client.get("/api/health").status_code == 200
    # Protected endpoint rejected without credentials
    assert client.get("/api/universe/catalog").status_code == 401
    # Accepted with valid Basic auth
    token = base64.b64encode(b"governor:test-secret-pw").decode()
    assert client.get("/api/universe/catalog", headers={"Authorization": f"Basic {token}"}).status_code == 200


def test_paper_sim_sell_first_plan_and_execution(monkeypatch, tmp_path):
    from wealth_management.execution import broker as broker_mod
    from wealth_management.execution import rebalancer as reb_mod

    monkeypatch.setattr(broker_mod, "SIM_STATE_PATH", tmp_path / "sim.json")
    monkeypatch.setattr(broker_mod, "AUDIT_LOG_PATH", tmp_path / "audit.jsonl")
    monkeypatch.setattr(
        reb_mod,
        "fetch_snapshots_batch",
        lambda tickers: {t: {"price": 100.0} for t in tickers},
    )

    r_reset = client.post("/api/execution/sim/reset", json={"cash": 100000.0})
    assert r_reset.status_code == 200
    assert r_reset.json()["cash"] == 100000.0

    r_plan = client.post(
        "/api/execution/plan",
        json={
            "broker": "paper_sim",
            "target_weights": {"SPY": 0.50, "TLT": 0.30, "GLD": 0.20},
            "order_type": "LIMIT",
            "cash_buffer_pct": 0.01,
        },
    )
    assert r_plan.status_code == 200
    plan = r_plan.json()
    assert plan["summary"]["order_count"] == 3
    assert plan["pre_trade_checks"]["cash_sufficient_no_margin"] is True

    # Execute into Paper Sim
    r_exec = client.post(
        "/api/execution/execute",
        json={"broker": "paper_sim", "orders": plan["orders"], "dry_run": False},
    )
    assert r_exec.status_code == 200
    assert r_exec.json()["submitted_count"] == 3
    assert len(r_exec.json()["account_after"]["positions"]) == 3


def test_strategy_manager_crud_endpoints(monkeypatch, tmp_path):
    from wealth_management.portfolios import strategies as strat_mod

    monkeypatch.setattr(strat_mod, "STRATEGIES_PATH", tmp_path / "strategies.json")

    r_list = client.get("/api/strategies")
    assert r_list.status_code == 200
    store = r_list.json()
    assert store["active_id"] == "strat_unified_core"
    assert len(store["strategies"]) == 3
    assert any(s["id"] == "strat_unified_41_42" for s in store["strategies"])
    base_cfg = store["strategies"][0]["config"]

    r_save = client.post(
        "/api/strategies",
        json={"name": "激进成长测试", "description": "满仓全凯利", "config": {**base_cfg, "unlevered_gamma": 1.0}},
    )
    assert r_save.status_code == 200
    new_id = r_save.json()["strategy"]["id"]
    assert len(r_save.json()["store"]["strategies"]) == 4

    r_act = client.post("/api/strategies/activate", json={"id": "strat_unified_core"})
    assert r_act.status_code == 200
    assert r_act.json()["active_id"] == "strat_unified_core"

    r_del = client.delete(f"/api/strategies/{new_id}")
    assert r_del.status_code == 200
    assert len(r_del.json()["strategies"]) == 3

