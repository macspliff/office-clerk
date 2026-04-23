#!/usr/bin/env node
/**
 * Build the Python backend via PyInstaller.
 *
 * Runs in the `backend/` folder and produces:
 *   backend/dist/office-clerk-backend/
 *     office-clerk-backend[.exe]
 *     _internal/...
 *
 * electron-builder later copies this whole directory into the packaged app
 * under Contents/Resources/backend/ (see the `extraResources` config in package.json).
 *
 * Requires Python + pip on the build machine, with pyinstaller installed.
 * Suggested: `pip install -r backend/requirements.txt -r backend/requirements-build.txt`
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, "..", "..", "backend");
const distDir = path.join(backendDir, "dist", "office-clerk-backend");

function run(cmd, args, opts = {}) {
  console.log(`$ ${cmd} ${args.join(" ")}`);
  const res = spawnSync(cmd, args, { stdio: "inherit", cwd: backendDir, ...opts });
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} exited with ${res.status}`);
  }
}

function pickPython() {
  // On Windows the launcher is typically `python`. On macOS/Linux modern installs
  // prefer `python3`. We probe both and use whichever responds first.
  for (const candidate of ["python3", "python"]) {
    const res = spawnSync(candidate, ["--version"], { stdio: "ignore" });
    if (res.status === 0) return candidate;
  }
  throw new Error("Could not find a Python interpreter. Install Python 3.11+ and retry.");
}

const python = pickPython();

console.log(`Cleaning previous build output in ${backendDir}/{build,dist}...`);
fs.rmSync(path.join(backendDir, "build"), { recursive: true, force: true });
fs.rmSync(path.join(backendDir, "dist"), { recursive: true, force: true });

console.log(`Using ${python} to run PyInstaller (spec: office-clerk-backend.spec)`);
run(python, ["-m", "PyInstaller", "--clean", "--noconfirm", "office-clerk-backend.spec"]);

if (!fs.existsSync(distDir)) {
  throw new Error(`Expected PyInstaller output directory not found: ${distDir}`);
}

const sizeBytes = (() => {
  let total = 0;
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else total += fs.statSync(p).size;
    }
  };
  walk(distDir);
  return total;
})();

console.log(
  `✓ Backend bundle built at ${distDir} (${(sizeBytes / 1024 / 1024).toFixed(1)} MB)`,
);
