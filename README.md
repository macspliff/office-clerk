# Office Clerk

**File Intelligence & Consolidation Tool (FICT)** — a desktop app for managing large, messy file collections.
This repo currently contains the **v0.1.0 vertical slice**: pick a folder → scan → see the file list with SHA256 hashes.

See `Office Clerk.docx` in this folder for the full v1.0 technical spec.

## Layout

```
Office Clerk/
├── backend/              Python FastAPI service (scanner, SQLite, REST API)
│   ├── app/
│   │   ├── main.py                FastAPI app factory + /health
│   │   ├── config.py              Storage paths, port, hash chunk size
│   │   ├── database.py            SQLAlchemy engine + session helpers
│   │   ├── models.py              Scan, File ORM models
│   │   ├── schemas.py             Pydantic request/response contracts
│   │   ├── scanner.py             Recursive walk + SHA256 hashing (skips OS noise)
│   │   └── routers/scan.py        POST /scan/start, GET /scan, GET /scan/{id}
│   ├── run_server.py              PyInstaller entrypoint (honors OFFICECLERK_{HOST,PORT,STORAGE})
│   ├── office-clerk-backend.spec  PyInstaller spec (onedir, hidden uvicorn imports)
│   ├── storage/                   SQLite DB + archive live here (gitignored, dev only)
│   ├── requirements.txt
│   └── requirements-build.txt     PyInstaller for packaging
└── frontend/             Electron + React + TypeScript
    ├── electron/
    │   ├── main.ts       Main process, window, native macOS chrome, theme IPC
    │   ├── backend.ts    Bundled-backend lifecycle: port allocation, spawn, health, teardown
    │   ├── menu.ts       Native application menu (mac gets proper App/Edit/View/Window)
    │   └── preload.ts    contextBridge → window.officeClerk
    ├── src/
    │   ├── App.tsx       Top-level UI with folder picker, scan polling, theme toggle
    │   ├── api.ts        Typed client for the FastAPI backend (resolves base URL via IPC)
    │   ├── main.tsx      React entry
    │   ├── styles.css    Light + dark themes via CSS variables
    │   └── types.d.ts    Ambient types for the preload bridge
    ├── scripts/
    │   └── build-backend.mjs      Runs PyInstaller; output bundled as extraResources
    ├── build/            Packaging assets (icon.icns etc. — see build/README.md)
    ├── index.html
    ├── package.json      Includes electron-builder config for macOS .app/.dmg
    ├── tsconfig.json         Renderer (React + Vite)
    ├── tsconfig.electron.json Main/preload (CommonJS for Electron)
    └── vite.config.ts
```

## First-time setup

### Backend (Python 3.11+)

**macOS / Linux:**
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
# If you'll be packaging the app, also install PyInstaller:
pip install -r requirements-build.txt
```

**Windows (PowerShell):**
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
# If you'll be packaging the app, also install PyInstaller:
pip install -r requirements-build.txt
```

> ⚠️ Use the venv. Installing into your system Python (skipping `activate`) will
> upgrade or downgrade other projects' dependencies and can cause conflicts.

### Frontend (Node 18+)

```bash
cd frontend
npm install
```

## Running the vertical slice

Open **two terminals**.

**Terminal 1 — backend:**

macOS / Linux:
```bash
cd backend
source .venv/bin/activate
python -m app.main
```

Windows:
```powershell
cd backend
.\.venv\Scripts\activate
python -m app.main
```

Serves on `http://127.0.0.1:8765`. Hit `http://127.0.0.1:8765/docs` for Swagger UI.

**Terminal 2 — frontend:**
```bash
cd frontend
npm run dev
```

Vite serves the renderer on `:5173` and Electron opens a window pointing at it
once both are ready.

> The app **must run in the Electron window**, not a regular browser.
> The folder picker uses native OS dialogs via IPC — a Chrome tab at
> `localhost:5173` will show `Cannot read properties of undefined (reading 'pickFolder')`.

### Using it

1. Click **Choose folder…** and pick any directory.
2. Click **Start scan**. The UI polls `/scan/{id}` every second and fills in the table as files are processed.
3. SHA256 hashes, size, extension, and modified time are shown per file.
4. **Light/Dark toggle** lives in the header. The app follows system appearance by default.

## macOS notes

### Native chrome
- Hidden-inset titlebar integrates the traffic lights into a slim header.
- Native menu bar with App / File / Edit / View / Window / Help. ⌘C, ⌘V, ⌘Q, ⌘W, etc. all work.
- Dark mode follows System Settings → Appearance and updates live without restart.

### Filesystem
- Scanner skips `.DS_Store`, `.localized`, `Thumbs.db`, `desktop.ini`, `ehthumbs.db`, `NTUSER.DAT`, plus hidden and system dirs (`.Spotlight-V100`, `.fseventsd`, `.Trashes`, `.TemporaryItems`, `System Volume Information`, `$RECYCLE.BIN`, `node_modules`, `__pycache__`).

### Permissions (Ventura and later)
On first scan of `~/Documents`, `~/Desktop`, or `~/Downloads`, macOS will prompt
the user to grant Office Clerk access to that folder. This is enforced by the
OS — no code change avoids it. We declare the usage strings in
`frontend/package.json` → `build.mac.extendInfo` so the prompt shows a reason.

External drives trigger the `NSRemovableVolumesUsageDescription` prompt.

## Windows notes

### Native chrome
- Standard Windows titlebar (not hidden — users expect to see the close/minimize/maximize controls where they are on Windows).
- Native menu bar with File / Edit / View / Window / Help.
- Dark mode follows Windows Settings → Personalization → Colors.

### Filesystem
- Scanner skips Windows noise files (`Thumbs.db`, `ehthumbs.db`, `desktop.ini`, `NTUSER.DAT`) and system dirs (`System Volume Information`, `$RECYCLE.BIN`, `RECYCLER`, `$WINDOWS.~BT`, `$WinREAgent`) so scanning `C:\` or `C:\Users\<you>` doesn't hang on protected areas.
- Unreadable files (locked by another process, ACL-denied) are logged and skipped — the scan keeps going.
- Long paths (>260 chars): the PyInstaller-bundled Python inherits Windows long-path support from the host OS. If users have disabled it via group policy, very deep folder trees may produce `stat` errors that get logged and skipped.

### Permissions
Unlike macOS, Windows doesn't prompt for folder access — NTFS ACLs either grant
access or they don't. If the user runs Office Clerk as a standard user and
points it at a system-owned folder (`C:\Windows`, another user's profile), the
scanner will log permission errors and skip those files rather than fail.

## Packaging on macOS (unsigned `.app` / `.dmg`)

The packaged app bundles **both** the Electron frontend and the Python backend,
so end users don't need Python installed. The packaging scripts invoke
`build:backend` (PyInstaller) automatically before electron-builder runs.

### Prerequisites on the build machine
- macOS (electron-builder can't cross-compile to `.app`/`.dmg`)
- Node 18+
- Python 3.11+ with `pip install -r backend/requirements.txt -r backend/requirements-build.txt`
  (PyInstaller must be importable by whichever Python is first on your `PATH`)

### Commands

From the `frontend/` folder:

```bash
# Just a runnable .app (fast, for local testing):
npm run package:mac:dir
# → release/mac-arm64/Office Clerk.app  (or mac-x64 on Intel)

# Full .dmg + .zip for both architectures:
npm run package:mac
# → release/Office Clerk-0.1.0-arm64.dmg
# → release/Office Clerk-0.1.0.dmg (x64)
# → release/Office Clerk-0.1.0-arm64-mac.zip
# → release/Office Clerk-0.1.0-mac.zip

# Apple Silicon only (smaller output, faster build):
npm run package:mac:arm64

# Rebuild just the Python bundle (useful when iterating on the backend):
npm run build:backend
# → backend/dist/office-clerk-backend/
```

### How backend bundling works
- `npm run build:backend` runs `scripts/build-backend.mjs`, which invokes
  PyInstaller with `backend/office-clerk-backend.spec` (onedir layout) and
  emits `backend/dist/office-clerk-backend/`.
- `package.json` → `build.extraResources` copies that directory into the
  packaged app under `Contents/Resources/backend/`.
- At runtime, `frontend/electron/backend.ts` picks a free TCP port, spawns
  the binary with `OFFICECLERK_HOST`, `OFFICECLERK_PORT`, and
  `OFFICECLERK_STORAGE` (pointed at `app.getPath("userData")/storage`), waits
  on `/health`, then passes the chosen base URL to the renderer via IPC.
- The backend is terminated on `before-quit` (SIGTERM, then SIGKILL after 3s).

### Per-architecture limitation
PyInstaller bundles a binary for the **host architecture only**. On an Apple
Silicon machine, `npm run package:mac` produces a working arm64 artifact; the
x64 artifact will contain an arm64 backend binary and won't launch on Intel
Macs. To ship both arches, run the packaging twice — once on Apple Silicon,
once on Intel — or use an Intel CI runner.

### Signing & notarization
The build is unsigned by default (`identity: null` in `package.json`). On
first launch users see:
> "Office Clerk" cannot be opened because Apple cannot check it for malicious software.

Workaround: right-click → Open → Open. Only required once per machine.
Bundled Python binaries (the backend and its `_internal/` dylibs) are also
unsigned and will trigger Gatekeeper quarantine checks the first time they're
executed — same right-click workaround applies, or sign everything with an
Apple Developer ID (~$99/year) and notarize for a friction-free install.

### Cross-compiling
`electron-builder` can produce Mac builds only on macOS. Building from Windows
or Linux is not supported for `.app`/`.dmg`. The Windows packaging script
(`npm run package:win`) produces an NSIS installer on Windows hosts.

## Packaging on Windows (unsigned NSIS installer)

Like the macOS build, the Windows package bundles the Python backend via
PyInstaller — end users don't need Python installed. The packaging script calls
`build:backend` before electron-builder runs.

### Prerequisites on the build machine
- Windows 10 or 11 (electron-builder can't cross-compile `.exe` installers from macOS/Linux)
- Node 18+
- Python 3.11+ with PyInstaller. From PowerShell:
  ```powershell
  cd backend
  python -m venv .venv
  .\.venv\Scripts\activate
  pip install -r requirements.txt
  pip install -r requirements-build.txt
  ```
  Then make sure the venv's `python.exe` is first on `PATH` for the rest of the
  packaging session (or deactivate the venv and install PyInstaller into your
  system Python — either works, but the venv is cleaner).

### Commands

From the `frontend/` folder (PowerShell or cmd):

```powershell
# Just a runnable app folder (fast, for local testing — no installer):
npm run package:win:dir
# → release\win-unpacked\Office Clerk.exe

# Full NSIS installer (distributable):
npm run package:win
# → release\Office Clerk Setup 0.1.0.exe

# Portable single-exe (no install, runs from anywhere):
npm run package:win:portable
# → release\Office-Clerk-0.1.0-portable.exe

# Rebuild just the Python bundle (useful when iterating on the backend):
npm run build:backend
# → backend\dist\office-clerk-backend\
```

### How backend bundling works on Windows
Same shape as on macOS:
- `build:backend` runs PyInstaller with `backend/office-clerk-backend.spec`.
  On Windows the spec emits `office-clerk-backend.exe` (with `console=False` so
  no stray console window flashes when Electron spawns it).
- `electron-builder` copies `backend/dist/office-clerk-backend/` into
  `resources\backend\` inside the installed app.
- At runtime, `frontend/electron/backend.ts` picks a free TCP port, spawns
  `resources\backend\office-clerk-backend.exe` with the storage directory
  pointed at `%APPDATA%\Office Clerk\storage\`, polls `/health`, and passes
  the base URL to the renderer.

### NSIS installer behavior
The installer is configured in `package.json` → `build.nsis`:
- **Per-user install** by default (`perMachine: false`) — avoids UAC prompt.
- **Install location is user-choosable** (`allowToChangeInstallationDirectory: true`).
- **Desktop + Start Menu shortcuts** are created.
- **User data survives uninstall** (`deleteAppDataOnUninstall: false`) so a
  reinstall picks up the same scan history. Uninstall leaves `%APPDATA%\Office Clerk\`
  in place; users can wipe it manually if they want a clean slate.
- **Runs after install** (`runAfterFinish: true`) — the installer launches the
  app on the final page.

### Per-architecture limitation
PyInstaller bundles a binary for the **host architecture only**. `package:win`
targets `x64` — if you need `arm64` (for Windows on ARM), add it to
`build.win.target` and run the packaging on an ARM64 host. Cross-arch within
Windows is not supported.

### SmartScreen warning on first launch
Because the installer and backend are unsigned, users double-clicking
`Office Clerk Setup 0.1.0.exe` will see:
> Windows protected your PC
> Microsoft Defender SmartScreen prevented an unrecognized app from starting.

Workaround: **More info** → **Run anyway**. Only required the first time a
given build is seen. Signing with an Authenticode certificate (~$200-400/year
from DigiCert, Sectigo, or SSL.com) removes this prompt, though brand-new
certificates still take a few hundred installs before they build enough
reputation to bypass SmartScreen entirely. EV (Extended Validation) code
signing certificates bypass it immediately but cost ~$400+/year.

The bundled `office-clerk-backend.exe` is also unsigned. When Electron spawns
it for the first time, Windows Defender may briefly scan it — expect an extra
1-2s on first launch, zero overhead on subsequent runs.

### Antivirus false positives
PyInstaller-built exes are a common false-positive trigger for Windows Defender
and third-party AV — the stub loader pattern overlaps with what some malware
families use. If you hit this during testing:
- Submit the binary to Microsoft at https://www.microsoft.com/wdsi/filesubmission
- Consider signing (see above) — signed binaries from a known publisher are
  rarely flagged.

## API surface (v0.1.0)

| Method | Path              | Purpose                                   |
|--------|-------------------|-------------------------------------------|
| GET    | `/health`         | liveness check                            |
| POST   | `/scan/start`     | kick off a scan, returns scan summary     |
| GET    | `/scan`           | list recent scans (most recent first)     |
| GET    | `/scan/{scan_id}` | scan summary + full file list             |

Request body for `POST /scan/start`:
```json
{ "paths": ["/Users/you/Documents"] }
```

## What's next (from the spec, in order)

1. **ContentIndex** — lazy text extraction for pdf/docx/xlsx/txt and disk-backed storage
2. **Similarity Engine** — TF-IDF cosine + local embeddings; populate `FileRelation`
3. **Diff Engine** — line-level for text, binary fallback, human-readable summaries
4. **Rules Engine** — classify exact / near / version / unused
5. **Action Engine** — dry-run preview, archive moves, rollback via `ActionLog.batch_id`
6. **Code signing & notarization** — required before distribution to non-developer end users

Each lands as a new slice: backend logic + one new UI surface.

## Safety rules (keep these sacred)

- Dry-run by default on every destructive action.
- **No permanent deletion in v1** — everything goes to `storage/archive/` with the original path preserved.
- Checksum before and after every action (already implemented structurally via SHA256; action-time validation lands with the Action Engine).
- Every action recorded in `ActionLog` with a `batch_id` so the user can roll back a whole batch or a single file.
