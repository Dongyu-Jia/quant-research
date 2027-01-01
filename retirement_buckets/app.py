"""Uvicorn server entrypoint for `retirement_buckets/`."""

from __future__ import annotations

import uvicorn

from retirement_buckets.config import RB_HOST, RB_PORT


def main() -> None:
    uvicorn.run(
        "retirement_buckets.api.server:app",
        host=RB_HOST,
        port=RB_PORT,
        reload=False,
        log_level="info",
    )


if __name__ == "__main__":
    main()
