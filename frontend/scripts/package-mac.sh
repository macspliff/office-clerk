#!/usr/bin/env bash
# One-shot macOS packaging for Office Clerk.
#
# Produces an unsigned, ready-to-test .dmg in frontend/release/.
# Handles backend venv + PyInstaller, renderer build, and electron-builder.
#
# Usage (from the repo root OR the frontend/ directory):
#   ./frontend/scripts/package-mac.sh              # build for host arch only (fast)
#   ./frontend/scripts/package-mac.sh --universal  # build arm64 + x64 artifacts
#   ./frontend/scripts/package-mac.sh --dir        # unpacked .app only, no .dmg (faster)
#
# Environment:
#   PYTHON     override python interpreter (default: python3)
#   SKIP_DEPS  if set, skip pip install and npm install (use cached state)

set -euo pipefail

# ------------------------------------------------------------------
# Resolve paths
# ------------------------------------------------------------------
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
frontend_dir="$(cd "${here}/.." && pwd)"
repo_root="$(cd "${frontend_dir}/.." && pwd)"
backend_dir="${repo_root}/backend"

# ------------------------------------------------------------------
# Parse args
# ------------------------------------------------------------------
mode="host"    # host | universal | dir
for arg in "$@"; do
  case "$arg" in
    --universal) mode="universal" ;;
    --dir)       mode="dir" ;;
    -h|--help)
      sed -n '2,15p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown arg: $arg" >&2
      exit 2
      ;;
  esac
done

# ------------------------------------------------------------------
# Pretty logging
# ------------------------------------------------------------------
if [[ -t 1 ]]; then
  B=$'\033[1m'; DIM=$'\033[2m'; RED=$'\033[31m'; GRN=$'\033[32m'; YEL=$'\033[33m'; N=$'\033[0m'
else
  B=""; DIM=""; RED=""; GRN=""; YEL=""; N=""
fi
step() { echo ""; echo "${B}==> $*${N}"; }
ok()   { echo "${GRN}✓${N} $*"; }
warn() { echo "${YEL}⚠${N}  $*" >&2; }
die()  { echo "${RED}✗${N} $*" >&2; exit 1; }

# ------------------------------------------------------------------
# Sanity checks
# ------------------------------------------------------------------
step "Checking host"
if [[ "$(uname -s)" != "Darwin" ]]; then
  die "This script must run on macOS (host is $(uname -s)). electron-builder cannot cross-compile to .app."
fi
ok "macOS $(sw_vers -productVersion) on $(uname -m)"

command -v node >/dev/null || die "node not found. Install Node 18+ (https://nodejs.org)."
ok "node $(node --version)"
command -v npm >/dev/null || die "npm not found."
ok "npm $(npm --version)"

PYTHON="${PYTHON:-python3}"
command -v "$PYTHON" >/dev/null || die "$PYTHON not found. Install Python 3.11+."
py_ver="$("$PYTHON" -c 'import sys;print("%d.%d"%sys.version_info[:2])')"
ok "$PYTHON $py_ver"

# Xcode Command Line Tools are needed by electron-builder (codesign, hdiutil,
# sips). Check for them early so the failure is obvious.
if ! xcode-select -p >/dev/null 2>&1; then
  die "Xcode Command Line Tools not installed. Run:  xcode-select --install"
fi
ok "Xcode CLT at $(xcode-select -p)"

# ------------------------------------------------------------------
# Backend venv + PyInstaller
# ------------------------------------------------------------------
step "Preparing backend venv"
venv="${backend_dir}/.venv"
if [[ ! -d "$venv" ]]; then
  "$PYTHON" -m venv "$venv"
  ok "created venv at ${DIM}${venv}${N}"
fi
# shellcheck disable=SC1091
source "${venv}/bin/activate"
ok "activated venv ($(python --version))"

if [[ -z "${SKIP_DEPS:-}" ]]; then
  step "Installing backend dependencies"
  pip install --quiet --upgrade pip
  pip install --quiet -r "${backend_dir}/requirements.txt"
  pip install --quiet -r "${backend_dir}/requirements-build.txt"
  ok "backend deps + PyInstaller installed"
else
  warn "SKIP_DEPS set — using existing venv state"
fi

# ------------------------------------------------------------------
# Frontend deps
# ------------------------------------------------------------------
step "Installing frontend dependencies"
cd "$frontend_dir"
if [[ -z "${SKIP_DEPS:-}" ]]; then
  npm install --no-audit --no-fund
  ok "npm install complete"
else
  warn "SKIP_DEPS set — skipping npm install"
fi

# ------------------------------------------------------------------
# Build backend bundle (PyInstaller)
# ------------------------------------------------------------------
step "Building Python backend bundle (PyInstaller)"
npm run build:backend
backend_out="${backend_dir}/dist/office-clerk-backend"
[[ -x "${backend_out}/office-clerk-backend" ]] || die "PyInstaller output not found at ${backend_out}"
sz="$(du -sh "${backend_out}" | cut -f1)"
ok "backend bundle: ${backend_out} (${sz})"

# ------------------------------------------------------------------
# Build renderer + electron
# ------------------------------------------------------------------
step "Building renderer (TypeScript + Vite) and electron main"
npm run build
ok "renderer bundle: frontend/dist/   electron bundle: frontend/dist-electron/"

# ------------------------------------------------------------------
# Run electron-builder
# ------------------------------------------------------------------
step "Packaging .app${B} (mode: ${mode})${N}"
case "$mode" in
  host)
    # Host arch only — arm64 on Apple Silicon, x64 on Intel.
    arch_flag=""
    if [[ "$(uname -m)" == "arm64" ]]; then arch_flag="--arm64"; else arch_flag="--x64"; fi
    node_modules/.bin/electron-builder --mac $arch_flag
    ;;
  universal)
    # Both arm64 and x64. Note: PyInstaller produces a host-arch binary, so
    # the non-host .dmg will contain the wrong-arch backend and won't launch
    # on that architecture. Use a real x64 Mac for distributable x64 builds.
    warn "Universal mode: the backend binary is host-arch only. See README."
    node_modules/.bin/electron-builder --mac
    ;;
  dir)
    arch_flag=""
    if [[ "$(uname -m)" == "arm64" ]]; then arch_flag="--arm64"; else arch_flag="--x64"; fi
    node_modules/.bin/electron-builder --mac --dir $arch_flag
    ;;
esac

# ------------------------------------------------------------------
# Summarize output
# ------------------------------------------------------------------
release="${frontend_dir}/release"
step "Done"
ok "Artifacts in ${release}/"
echo ""
find "$release" -maxdepth 2 \( -name "*.dmg" -o -name "*.zip" -o -name "*.app" \) 2>/dev/null \
  | sort | while read -r f; do
  s="$(du -sh "$f" | cut -f1)"
  echo "  ${DIM}${s}${N}  $f"
done
echo ""
echo "${B}Next:${N}"
if [[ "$mode" == "dir" ]]; then
  echo "  open \"${release}/mac-$(uname -m)/Office Clerk.app\""
else
  echo "  open \"${release}/\""
  echo "  Double-click the .dmg, drag Office Clerk to Applications."
  echo "  ${YEL}First launch:${N} right-click Office Clerk → Open → Open (Gatekeeper workaround)."
fi
