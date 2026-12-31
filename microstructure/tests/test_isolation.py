"""Enforce strict architectural isolation between Track 2 and Track 1.

Track 2 (`microstructure/`) must NEVER import from Track 1 (`wealth_management/`),
must use its own data/cache directories, and must enforce hard Databento USD caps.
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

from microstructure.config import COST_LEDGER_PATH, MS_ROOT, PROCESSED_DIR, RAW_DIR, load_config
from microstructure.data.databento_client import CostLimitExceededError, CostQuote, GuardedDatabentoClient

MS_DIR = Path(__file__).resolve().parents[1]


def test_zero_imports_from_wealth_management() -> None:
    """No Python module inside `microstructure/` may import `wealth_management`."""
    offenders: list[str] = []
    for py_file in MS_DIR.rglob("*.py"):
        if ".venv" in py_file.parts:
            continue
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name == "wealth_management" or alias.name.startswith("wealth_management."):
                        offenders.append(f"{py_file}: import {alias.name}")
            elif isinstance(node, ast.ImportFrom):
                mod = node.module or ""
                if mod == "wealth_management" or mod.startswith("wealth_management."):
                    offenders.append(f"{py_file}: from {mod} import ...")
    assert offenders == [], f"Track 2 must never import Track 1: {offenders}"


def test_paths_and_ports_isolated_from_track1() -> None:
    cfg = load_config()
    assert "wealth_management" not in str(RAW_DIR)
    assert "wealth_management" not in str(PROCESSED_DIR)
    assert "wealth_management" not in str(COST_LEDGER_PATH)
    assert RAW_DIR.is_relative_to(MS_ROOT)
    assert cfg.ibkr_client_id != 11, "Track 2 must not share Track 1's IBKR_CLIENT_ID=11"
    assert cfg.ui_port != 8501, "Track 2 must not share Track 1's UI port 8501"
    assert cfg.max_request_usd <= 20.0
    assert cfg.max_total_usd <= 50.0


def test_cost_guard_blocks_oversized_request(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Even if a bug tries to download L3 tick data, the USD cap must abort before download."""
    from microstructure.config import Track2Config

    cfg = Track2Config(
        databento_api_key="db-dummy-key-for-unit-test",
        max_request_usd=1.00,
        max_total_usd=5.00,
        sec_user_agent="Test/1.0",
        ibkr_host="127.0.0.1",
        ibkr_port=4002,
        ibkr_client_id=21,
        ui_port=8502,
    )
    client = GuardedDatabentoClient(
        config=cfg,
        raw_dir=tmp_path / "raw",
        ledger_path=tmp_path / "cost_ledger.jsonl",
    )

    def _fake_quote(*args, **kwargs) -> CostQuote:
        return CostQuote(
            dataset="XNAS.ITCH",
            schema="mbo",
            symbols=("NVDA",),
            start="2025-01-01",
            end="2026-01-01",
            cost_usd=99.50,
            billable_bytes=200 * 1024 * 1024,
        )

    monkeypatch.setattr(client, "quote_cost", _fake_quote)
    with pytest.raises(CostLimitExceededError):
        client.fetch_dataframe("XNAS.ITCH", "mbo", ["NVDA"], "2025-01-01", "2026-01-01")
