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
from .routers import batch as batch_router
from .routers import scan as scan_router


def create_app() -> FastAPI:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    init_db()

    app = FastAPI(
        title="Office Clerk API",
        version="0.1.0",
        description="File Intelligence & Consolidation Tool - local backend service.",
    )

    # Electron renderer hits us over loopback. Dev vite serves from a different
    # port so we allow all origins - safe because we only listen on 127.0.0.1.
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
    app.include_router(batch_router.scan_extensions_router)
    app.include_router(batch_router.batch_router)
    app.include_router(batch_router.action_router)
    return app


app = create_app()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host=HOST, port=PORT, reload=True)
