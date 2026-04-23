"""FastAPI app factory + entrypoint.

Run with:
    uvicorn app.main:app --host 127.0.0.1 --port 8765 --reload
or:
    python -m app.main
"""

from __future__ import annotations

import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import HOST, PORT
from .database import init_db
from .routers import scan as scan_router


def create_app() -> FastAPI:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    init_db()

    app = FastAPI(
        title="Office Clerk API",
        version="0.1.0",
        description="File Intelligence & Consolidation Tool — local backend service.",
    )

    # The Electron renderer hits us over http://127.0.0.1:PORT. In dev, Vite serves
    # the renderer on a different port so we need to allow those origins. This is
    # safe because the server only listens on loopback.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(scan_router.router)
    return app


app = create_app()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host=HOST, port=PORT, reload=True)
