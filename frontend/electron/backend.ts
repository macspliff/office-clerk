/**
 * Backend lifecycle manager.
 *
 * In a packaged app:
 *   - Finds the bundled PyInstaller backend under `Resources/backend/`.
 *   - Picks a free localhost port (so users who have the dev backend running on
 *     8765 can still open the packaged app without a conflict).
 *   - Spawns the backend with env vars pointing storage at `app.getPath("userData")`.
 *   - Polls `/health` until it responds, then resolves.
 *   - On app quit, sends SIGTERM, then SIGKILL after a grace period.
 *
 * In dev mode (`!app.isPackaged`):
 *   - Does nothing. The developer runs `python -m app.main` manually.
 *   - Returns the default `http://127.0.0.1:8765`.
 */

import { ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { app } from "electron";

/** Port used by the dev backend. Must match backend/app/config.py default. */
const DEV_PORT = 8765;

/** How long to wait for `/health` to respond before giving up. */
const HEALTH_TIMEOUT_MS = 20_000;

/** How long to wait after SIGTERM before escalating to SIGKILL. */
const SIGTERM_GRACE_MS = 3_000;

let backendProcess: ChildProcess | null = null;
let apiBase: string = `http://127.0.0.1:${DEV_PORT}`;

/** Absolute path to the bundled backend executable, or null in dev. */
function resolveBackendBinary(): string | null {
  if (!app.isPackaged) return null;

  const binaryName =
    process.platform === "win32" ? "office-clerk-backend.exe" : "office-clerk-backend";

  // electron-builder places extraResources under Contents/Resources on mac and
  // resources/ next to the executable on Windows/Linux. process.resourcesPath
  // abstracts that difference.
  return path.join(process.resourcesPath, "backend", binaryName);
}

/** Ask the OS for a free port on 127.0.0.1. Race-free enough for this use case. */
function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr && typeof addr === "object") {
        const { port } = addr;
        server.close(() => resolve(port));
      } else {
        server.close();
        reject(new Error("Could not determine a free port"));
      }
    });
  });
}

/** Poll `/health` until 200 OK or timeout. */
async function waitForHealth(baseUrl: string, timeoutMs: number): Promise<void> {
  const started = Date.now();
  let lastError: unknown = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return;
      lastError = new Error(`/health returned ${res.status}`);
    } catch (e) {
      lastError = e;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const reason = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`Backend did not become healthy within ${timeoutMs}ms: ${reason}`);
}

/**
 * Launch the backend and wait until it's ready.
 * Returns the base URL the renderer should use.
 */
export async function startBackend(): Promise<string> {
  if (!app.isPackaged) {
    // Dev: assume the user is running `python -m app.main` in a sidecar terminal.
    apiBase = `http://127.0.0.1:${DEV_PORT}`;
    return apiBase;
  }

  const binary = resolveBackendBinary();
  if (!binary || !fs.existsSync(binary)) {
    throw new Error(
      `Bundled backend binary not found. Expected at: ${binary}\n` +
        "Did you run `npm run build:backend` before packaging?",
    );
  }

  // Persistent storage — SQLite DB + archive live here forever. Must NOT go
  // inside the .app bundle (read-only) or /tmp (ephemeral).
  const storageDir = path.join(app.getPath("userData"), "storage");
  fs.mkdirSync(storageDir, { recursive: true });

  const port = await findFreePort();
  apiBase = `http://127.0.0.1:${port}`;

  backendProcess = spawn(binary, [], {
    env: {
      ...process.env,
      OFFICECLERK_HOST: "127.0.0.1",
      OFFICECLERK_PORT: String(port),
      OFFICECLERK_STORAGE: storageDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
    // detached=false ensures the child dies with us even on hard Electron crashes.
    detached: false,
  });

  backendProcess.stdout?.on("data", (chunk: Buffer) => {
    process.stdout.write(`[backend] ${chunk.toString()}`);
  });
  backendProcess.stderr?.on("data", (chunk: Buffer) => {
    process.stderr.write(`[backend] ${chunk.toString()}`);
  });
  backendProcess.on("exit", (code, signal) => {
    console.error(`[backend] exited code=${code} signal=${signal}`);
    backendProcess = null;
  });
  backendProcess.on("error", (err) => {
    console.error("[backend] spawn error:", err);
  });

  await waitForHealth(apiBase, HEALTH_TIMEOUT_MS);
  console.log(`[backend] ready at ${apiBase}`);
  return apiBase;
}

/**
 * Gracefully shut the backend down. Called from Electron's `before-quit`.
 * Does nothing in dev (nothing to stop).
 */
export function stopBackend(): void {
  if (!backendProcess) return;

  const p = backendProcess;
  backendProcess = null;

  try {
    p.kill("SIGTERM");
  } catch {
    /* already dead */
  }

  // Escalate if it doesn't exit on its own.
  setTimeout(() => {
    if (p.exitCode === null && !p.killed) {
      try {
        p.kill("SIGKILL");
      } catch {
        /* ignore */
      }
    }
  }, SIGTERM_GRACE_MS).unref();
}

/** The URL the renderer should talk to. Valid after `startBackend()` resolves. */
export function getApiBase(): string {
  return apiBase;
}
