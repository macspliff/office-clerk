# -*- mode: python ; coding: utf-8 -*-
# PyInstaller spec for the Office Clerk backend service.
#
# Build with:
#   cd backend
#   python -m PyInstaller --clean office-clerk-backend.spec
#
# Output:
#   backend/dist/office-clerk-backend/            (onedir layout)
#     office-clerk-backend[.exe]                  executable the Electron app spawns
#     _internal/                                  Python runtime + bundled libs

import sys

block_cipher = None

# Uvicorn lazily imports protocol plugins, which breaks PyInstaller's static
# analysis — we list them explicitly so they're included in the bundle.
hidden_imports = [
    "uvicorn",
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.loops.asyncio",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.protocols.websockets.wsproto_impl",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "uvicorn.lifespan.off",
    # SQLAlchemy lazily loads the sqlite dialect
    "sqlalchemy.dialects.sqlite",
    # FastAPI pulls these transitively but PyInstaller sometimes misses them
    "email.mime.multipart",
    "email.mime.text",
]

# On Windows we want no console window when spawned from Electron. On macOS/Linux
# the child process inherits no terminal anyway, so console=True is harmless and
# useful for stderr capture during development.
WIN = sys.platform == "win32"

a = Analysis(
    ["run_server.py"],
    pathex=[],
    binaries=[],
    datas=[],
    hiddenimports=hidden_imports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        # Keep the bundle lean — we don't ship tests or interactive tooling.
        "tkinter",
        "matplotlib",
        "pytest",
    ],
    win_no_prefer_redirects=False,
    win_private_assemblies=False,
    cipher=block_cipher,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="office-clerk-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=not WIN,  # hide console window on Windows, keep on mac/linux for logs
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,  # matches the CPython arch you build with
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="office-clerk-backend",
)
