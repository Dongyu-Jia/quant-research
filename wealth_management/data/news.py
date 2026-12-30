"""Financial news aggregator (Yahoo Finance RSS + SEC EDGAR filings + optional Finnhub)."""

from __future__ import annotations

import json
import time
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import requests

from wealth_management.config import CACHE_DIR, FINNHUB_API_KEY, NEWS_CACHE_TTL
from wealth_management.data.fundamentals import fetch_recent_sec_filings

YAHOO_RSS_URL = "https://feeds.finance.yahoo.com/rss/2.0/headline?s={sym}&region=US&lang=en-US"
FINNHUB_NEWS_URL = "https://finnhub.io/api/v1/company-news"


def _is_fresh(path: Path, ttl: int) -> bool:
    return path.exists() and (time.time() - path.stat().st_mtime) < ttl


def _fetch_yahoo_rss(sym: str, limit: int = 10) -> list[dict[str, str]]:
    url = YAHOO_RSS_URL.format(sym=sym)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            xml_bytes = resp.read()
        root = ET.fromstring(xml_bytes)
        items = []
        for el in root.findall(".//item")[:limit]:
            title = (el.findtext("title") or "").strip()
            pub = (el.findtext("pubDate") or "").strip()
            link = (el.findtext("link") or "").strip()
            desc = (el.findtext("description") or "").strip()
            if title:
                items.append(
                    {
                        "source": "Yahoo Finance RSS",
                        "published": pub[:25],
                        "title": title,
                        "summary": desc[:260],
                        "link": link,
                    }
                )
        return items
    except Exception:
        return []


def _fetch_finnhub_news(sym: str, api_key: str, limit: int = 8) -> list[dict[str, str]]:
    if not api_key:
        return []
    end = datetime.utcnow().strftime("%Y-%m-%d")
    start = (datetime.utcnow() - timedelta(days=30)).strftime("%Y-%m-%d")
    try:
        resp = requests.get(
            FINNHUB_NEWS_URL,
            params={"symbol": sym, "from": start, "to": end, "token": api_key},
            timeout=10,
        )
        if resp.status_code != 200:
            return []
        data = resp.json()
        if not isinstance(data, list):
            return []
        out = []
        for row in data[:limit]:
            title = str(row.get("headline") or "").strip()
            if not title:
                continue
            ts = row.get("datetime")
            pub = datetime.utcfromtimestamp(ts).strftime("%Y-%m-%d") if ts else ""
            out.append(
                {
                    "source": f"Finnhub ({row.get('source', 'News')})",
                    "published": pub,
                    "title": title,
                    "summary": str(row.get("summary") or "")[:260],
                    "link": str(row.get("url") or ""),
                }
            )
        return out
    except Exception:
        return []


def fetch_ticker_news(
    ticker: str,
    limit: int = 10,
    finnhub_api_key: str | None = None,
    force_refresh: bool = False,
) -> list[dict[str, Any]]:
    """Aggregate recent headlines from Yahoo RSS, optional Finnhub, and SEC EDGAR."""
    sym = ticker.strip().upper()
    cache_path = CACHE_DIR / f"news_{sym}.json"
    if not force_refresh and _is_fresh(cache_path, NEWS_CACHE_TTL):
        try:
            return json.loads(cache_path.read_text(encoding="utf-8"))[:limit]
        except Exception:
            pass

    items: list[dict[str, Any]] = []
    seen_titles: set[str] = set()

    key = (finnhub_api_key or FINNHUB_API_KEY).strip()
    sources = (
        _fetch_finnhub_news(sym, key, limit=6)
        + _fetch_yahoo_rss(sym, limit=limit)
        + fetch_recent_sec_filings(sym, limit=3)
    )
    for it in sources:
        norm = it["title"].lower()[:80]
        if norm not in seen_titles:
            seen_titles.add(norm)
            items.append(it)

    try:
        cache_path.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass
    return items[:limit]
