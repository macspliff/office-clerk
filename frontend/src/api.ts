/**
 * Typed client for the FastAPI backend.
 *
 * The base URL is resolved asynchronously on first use:
 *   - In Electron (packaged or dev): ask the main process via `window.officeClerk.getApiBase()`.
 *     Main knows the real port because it either spawned the backend (packaged)
 *     or is configured with the dev default (dev).
 *   - In a plain browser (no Electron): fall back to VITE_API_BASE or :8765.
 */

export interface ScanSummary {
  id: string;
  status: "running" | "completed" | "failed" | string;
  started_at: string;
  completed_at: string | null;
  error: string | null;
  file_count: number;
}

export interface FileOut {
  id: string;
  path: string;
  name: string;
  extension: string;
  size: number;
  hash: string | null;
  mime_type: string | null;
  modified_at: string | null;
}

export interface ScanResult {
  scan: ScanSummary;
  files: FileOut[];
}

let apiBasePromise: Promise<string> | null = null;

function resolveApiBase(): Promise<string> {
  if (apiBasePromise) return apiBasePromise;
  const officeClerk = typeof window !== "undefined" ? window.officeClerk : undefined;
  if (officeClerk?.getApiBase) {
    apiBasePromise = officeClerk.getApiBase();
  } else {
    const fallback = import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8765";
    apiBasePromise = Promise.resolve(fallback);
  }
  return apiBasePromise;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const base = await resolveApiBase();
  const res = await fetch(base + path, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error("API " + res.status + " " + res.statusText + ": " + body);
  }
  return (await res.json()) as T;
}

export function startScan(paths: string[]): Promise<ScanSummary> {
  return request<ScanSummary>("/scan/start", {
    method: "POST",
    body: JSON.stringify({ paths }),
  });
}

export function getScan(scanId: string): Promise<ScanResult> {
  return request<ScanResult>("/scan/" + scanId);
}

export function health(): Promise<{ status: string }> {
  return request<{ status: string }>("/health");
}
