"""Cost-guarded Databento historical client for Track 2 (`microstructure/`).

Every paid historical pull enforces:
1. Local Parquet cache lookup first (zero repeat charges).
2. Free pre-flight `metadata.get_cost()` check.
3. Hard per-request (`MS_DATABENTO_MAX_REQUEST_USD`) and cumulative ledger
   (`MS_DATABENTO_MAX_TOTAL_USD`) spending ceilings.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Sequence

import databento as db
import pandas as pd

from microstructure.config import COST_LEDGER_PATH, RAW_DIR, Track2Config, load_config


class CostLimitExceededError(RuntimeError):
    """Raised when a Databento request exceeds configured USD safety caps."""


@dataclass(frozen=True)
class CostQuote:
    dataset: str
    schema: str
    symbols: tuple[str, ...]
    start: str
    end: str
    cost_usd: float
    billable_bytes: int

    @property
    def billable_mb(self) -> float:
        return self.billable_bytes / (1024.0 * 1024.0)


class GuardedDatabentoClient:
    """Databento wrapper with local Parquet caching and strict USD spend caps."""

    def __init__(
        self,
        config: Track2Config | None = None,
        raw_dir: Path | None = None,
        ledger_path: Path | None = None,
    ) -> None:
        self.config = config or load_config()
        if not self.config.databento_api_key:
            raise ValueError(
                "DATABENTO_API_KEY is missing in microstructure/.env"
            )
        self.raw_dir = raw_dir or RAW_DIR
        self.ledger_path = ledger_path or COST_LEDGER_PATH
        self.raw_dir.mkdir(parents=True, exist_ok=True)
        self.ledger_path.parent.mkdir(parents=True, exist_ok=True)
        self._client = db.Historical(key=self.config.databento_api_key)

    def spent_usd(self) -> float:
        """Total USD recorded in the local Track 2 spend ledger."""
        if not self.ledger_path.exists():
            return 0.0
        total = 0.0
        for line in self.ledger_path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
                total += float(rec.get("cost_usd", 0.0))
            except (json.JSONDecodeError, ValueError):
                continue
        return round(total, 6)

    def list_datasets(self) -> list[str]:
        """Free metadata call: list all accessible Databento datasets."""
        return list(self._client.metadata.list_datasets())

    def list_schemas(self, dataset: str) -> list[str]:
        """Free metadata call: list schemas available in a dataset."""
        return list(self._client.metadata.list_schemas(dataset=dataset))

    def get_dataset_range(self, dataset: str) -> dict:
        """Free metadata call: start/end timestamps available for a dataset."""
        return dict(self._client.metadata.get_dataset_range(dataset=dataset))

    def quote_cost(
        self,
        dataset: str,
        schema: str,
        symbols: Sequence[str] | str,
        start: str,
        end: str,
        stype_in: str = "raw_symbol",
    ) -> CostQuote:
        """Free pre-flight check returning exact USD cost and billable size."""
        sym_tuple = (symbols,) if isinstance(symbols, str) else tuple(symbols)
        cost = float(
            self._client.metadata.get_cost(
                dataset=dataset,
                schema=schema,
                symbols=list(sym_tuple),
                start=start,
                end=end,
                stype_in=stype_in,
            )
        )
        size = int(
            self._client.metadata.get_billable_size(
                dataset=dataset,
                schema=schema,
                symbols=list(sym_tuple),
                start=start,
                end=end,
                stype_in=stype_in,
            )
        )
        return CostQuote(
            dataset=dataset,
            schema=schema,
            symbols=sym_tuple,
            start=start,
            end=end,
            cost_usd=cost,
            billable_bytes=size,
        )

    def _cache_path(
        self,
        dataset: str,
        schema: str,
        symbols: Sequence[str],
        start: str,
        end: str,
        stype_in: str,
    ) -> Path:
        key_payload = json.dumps(
            {
                "dataset": dataset,
                "schema": schema,
                "symbols": sorted(symbols),
                "start": start,
                "end": end,
                "stype_in": stype_in,
            },
            sort_keys=True,
        )
        digest = hashlib.sha256(key_payload.encode("utf-8")).hexdigest()[:16]
        safe_ds = dataset.replace(".", "_")
        safe_sc = schema.replace("-", "_")
        return self.raw_dir / safe_ds / f"{safe_sc}_{digest}.parquet"

    def _record_spend(self, quote: CostQuote, cache_path: Path) -> None:
        entry = {
            "ts_utc": datetime.now(timezone.utc).isoformat(),
            "dataset": quote.dataset,
            "schema": quote.schema,
            "symbols_count": len(quote.symbols),
            "symbols_sample": list(quote.symbols[:10]),
            "start": quote.start,
            "end": quote.end,
            "cost_usd": quote.cost_usd,
            "billable_bytes": quote.billable_bytes,
            "cache_path": str(cache_path.relative_to(self.raw_dir.parent)),
        }
        with self.ledger_path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry) + "\n")

    def fetch_dataframe(
        self,
        dataset: str,
        schema: str,
        symbols: Sequence[str] | str,
        start: str,
        end: str,
        stype_in: str = "raw_symbol",
        force_refresh: bool = False,
        allow_paid: bool = True,
        cache_path: Path | None = None,
    ) -> tuple[pd.DataFrame, CostQuote | None, bool]:
        """Fetch historical data as DataFrame, using Parquet cache & USD caps.

        Returns `(df, quote_or_none, cache_hit)`.
        """
        sym_list = [symbols] if isinstance(symbols, str) else list(symbols)
        target_path = cache_path or self._cache_path(
            dataset, schema, sym_list, start, end, stype_in
        )
        if target_path.exists() and not force_refresh:
            return pd.read_parquet(target_path), None, True

        quote = self.quote_cost(
            dataset=dataset,
            schema=schema,
            symbols=sym_list,
            start=start,
            end=end,
            stype_in=stype_in,
        )
        if not allow_paid and quote.cost_usd > 0.0:
            raise CostLimitExceededError(
                f"Paid download blocked (allow_paid=False); quoted ${quote.cost_usd:.4f}"
            )
        if quote.cost_usd > self.config.max_request_usd:
            raise CostLimitExceededError(
                f"Request cost ${quote.cost_usd:.4f} exceeds per-request cap "
                f"${self.config.max_request_usd:.2f}"
            )
        already_spent = self.spent_usd()
        if already_spent + quote.cost_usd > self.config.max_total_usd:
            raise CostLimitExceededError(
                f"Cumulative cost ${already_spent + quote.cost_usd:.4f} exceeds "
                f"Track 2 total cap ${self.config.max_total_usd:.2f}"
            )

        store = self._client.timeseries.get_range(
            dataset=dataset,
            schema=schema,
            symbols=sym_list,
            start=start,
            end=end,
            stype_in=stype_in,
        )
        df = store.to_df()
        if df.index.name:
            df = df.reset_index()
        target_path.parent.mkdir(parents=True, exist_ok=True)
        df.to_parquet(target_path, index=False)
        self._record_spend(quote, target_path)
        return df, quote, False
