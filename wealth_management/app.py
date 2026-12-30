"""One-command launcher compatible with local dev and cloud platforms ($PORT)."""

from __future__ import annotations

import os
import uvicorn


def main() -> None:
    host = os.getenv("WM_HOST", "0.0.0.0" if os.getenv("PORT") else "127.0.0.1")
    port = int(os.getenv("PORT", os.getenv("WM_PORT", "8501")))
    uvicorn.run("wealth_management.api.server:app", host=host, port=port, reload=False)


if __name__ == "__main__":
    main()
