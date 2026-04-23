# Office Clerk — macOS Sequoia quickstart

Zero-to-testable `.dmg` on a macOS Sequoia (15.x) machine. If you just want to
run real-world tests on your own Mac, this is the shortest path.

The full README has deeper notes on signing, multi-arch builds, filesystem
skips, and per-platform caveats. This file is the happy path.

## Prerequisites

You need three things on the Mac before the script can run:

1. **Xcode Command Line Tools** — provides `codesign`, `hdiutil`, `sips`, etc.
   electron-builder and PyInstaller both fail without it.
   ```bash
   xcode-select --install
   ```
   (Accept the prompt. ~2 min download.)

2. **Python 3.11+** — for the backend and PyInstaller.
   - Recommended: [python.org installer](https://www.python.org/downloads/macos/)
     (the system `/usr/bin/python3` on Sequoia is 3.9 and is not sufficient).
   - Verify with `python3 --version` — should print `Python 3.11.x` or newer.

3. **Node 18+** — for Electron, Vite, and electron-builder.
   - Recommended: `brew install node` or [nodejs.org](https://nodejs.org/).
   - Verify with `node --version`.

No other setup is required. The packaging script creates its own Python venv
and runs `npm install` itself.

## Build the `.dmg`

From the repo root:

```bash
./frontend/scripts/package-mac.sh
```

That's it. The script:

1. Confirms you're on macOS with the tools above.
2. Creates `backend/.venv/`, installs backend deps + PyInstaller.
3. Runs `npm install` in `frontend/`.
4. Builds the Python backend into a self-contained onedir bundle
   (`backend/dist/office-clerk-backend/`).
5. Builds the renderer (TypeScript → Vite) and the Electron main process.
6. Runs `electron-builder` to produce the `.dmg` and `.zip` in
   `frontend/release/`.

First run takes ~3–5 minutes (mostly pip installs). Subsequent runs are ~1 min
if you pass `SKIP_DEPS=1`:

```bash
SKIP_DEPS=1 ./frontend/scripts/package-mac.sh
```

### Faster iteration (no .dmg, just the .app)

For testing your own changes without waiting for DMG compression:

```bash
./frontend/scripts/package-mac.sh --dir
open frontend/release/mac-arm64/Office\ Clerk.app
```

## Install & run

Open `frontend/release/`. You'll see something like:

```
Office Clerk-0.1.0-arm64.dmg          ~130 MB
Office Clerk-0.1.0-arm64-mac.zip      ~128 MB
```

1. Double-click the `.dmg`.
2. Drag **Office Clerk** into **Applications**.
3. Eject the DMG.
4. Open **Applications** in Finder.

### First launch: Gatekeeper

Because the build is unsigned, a plain double-click will show:

> "Office Clerk" cannot be opened because Apple cannot check it for
> malicious software.

**Workaround (one-time per Mac):**
- **Right-click** Office Clerk in Applications → **Open**.
- macOS asks again, but now offers an **Open** button. Click it.
- Subsequent launches work normally.

On Sequoia (15.x), the right-click workaround still works but is slightly
harder to find than on older macOS. If the **Open** button is greyed out:
- **System Settings → Privacy & Security**, scroll to the Security section.
- You'll see a line like "Office Clerk was blocked…" with an **Open Anyway**
  button. Click it, then re-launch normally.

### First scan: folder access prompts

When you pick a folder and click **Start scan**, macOS may prompt once per
sensitive folder:

> "Office Clerk" would like to access files in your **Documents** folder.

Allow it. These prompts use the reasons we declared in
`frontend/package.json` → `build.mac.extendInfo`, so the user sees a sane
explanation. Once granted, the permission is remembered per
**System Settings → Privacy & Security → Files and Folders**.

If you plan to scan wide-reaching locations (whole `~`, an external drive's
root, network mounts), grant **Full Disk Access** to avoid piecemeal prompts:
- **System Settings → Privacy & Security → Full Disk Access → +** → select
  `Office Clerk`.

## Using the app

1. Click **Choose folder…**, pick any directory.
2. Click **Start scan**. Progress shows in the table as the backend hashes files.
3. Light/Dark toggle is in the header; the app also follows System Appearance.

The scan database and any archived files live at
`~/Library/Application Support/Office Clerk/storage/`. This survives app
updates and uninstalls; delete the folder manually if you want a clean slate.

## Uninstalling

```bash
rm -rf "/Applications/Office Clerk.app"
rm -rf "$HOME/Library/Application Support/Office Clerk"
rm -rf "$HOME/Library/Logs/Office Clerk"       # if any
rm -rf "$HOME/Library/Saved Application State/com.officeclerk.app.savedState"
```

Or just drag the `.app` to Trash if you don't care about residual data.

## Troubleshooting

**"backend did not start" dialog on first launch**
- Usually means PyInstaller bundled a macOS binary for the wrong arch. Confirm
  with: `file "/Applications/Office Clerk.app/Contents/Resources/backend/office-clerk-backend"`
  — it should say `Mach-O 64-bit executable arm64` on Apple Silicon.
- If it's x64 on an ARM Mac (or vice versa), rebuild on the target arch.

**Gatekeeper refuses even after right-click → Open**
- On Sequoia the flow moved to System Settings. See the "Open Anyway" note above.

**PyInstaller step fails with "No module named …"**
- Usually means the spec is missing a hidden import. Add it to `hidden_imports`
  in `backend/office-clerk-backend.spec` and re-run the script.

**App launches, backend never responds, fatal dialog after 20s**
- Check Console.app for lines tagged `[backend]` — they're printed to stderr
  by the Electron main process.
- Run the backend binary directly to see the error:
  ```bash
  "/Applications/Office Clerk.app/Contents/Resources/backend/office-clerk-backend"
  ```

**"spawn EACCES" or "cannot execute binary file"**
- PyInstaller's exec bit got stripped (sometimes happens when the repo lives
  on a network share or a case-insensitive filesystem). Re-run the script from
  a local directory, or:
  ```bash
  chmod +x backend/dist/office-clerk-backend/office-clerk-backend
  ```

**Need more detail**
- See `README.md` → "Packaging on macOS" for the full flow, per-arch
  limitations, and signing/notarization notes.
