/**
 * Typed client for the FastAPI backend.
 *
 * Base URL resolution:
 *  - In Electron: ask the main process via window.officeClerk.getApiBase().
 *  - In a plain browser: fall back to VITE_API_BASE or :8765.
 */

// ── Response types ────────────────────────────────────────────────────────────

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
  current_path: string | null;
  name: string;
  extension: string;
  size: number;
  hash: string | null;
  mime_type: string | null;
  modified_at: string | null;
  status: string;
}

export interface ScanResult {
  scan: ScanSummary;
  files: FileOut[];
}

export interface DuplicateGroup {
  hash: string;
  size: number;
  keeper_id: string;
  files: FileOut[];
}

export interface DryRunFileAction {
  file_id: string;
  name: string;
  original_path: string;
  archive_path: string;
  size: number;
  hash: string | null;
}

export interface DryRunPreview {
  scan_id: string;
  total_files: number;
  total_bytes: number;
  actions: DryRunFileAction[];
}

export interface ActionOut {
  id: string;
  batch_id: string;
  file_id: string;
  sequence: number;
  action_type: string;
  original_path: string;
  new_path: string | null;
  checksum_before: string | null;
  checksum_after: string | null;
  status: string;
  error: string | null;
  created_at: string;
}

export interface BatchSummary {
  id: string;
  scan_id: string;
  kind: string;
  status: string;
  label: string | null;
  error: string | null;
  started_at: string;
  completed_at: string | null;
  reverts_batch_id: string | null;
  action_count: number;
  success_count: number;
}

export interface BatchDetail {
  batch: BatchSummary;
  actions: ActionOut[];
}

// ── Base URL resolution ───────────────────────────────────────────────────────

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

// ── Scan ─────────────────────────────────────────────────────────────────────

export function startScan(paths: string[]): Promise<ScanSummary> {
  return request<ScanSummary>("/scan/start", {
    method: "POST",
    body: JSON.stringify({ paths }),
  });
}

export function listScans(): Promise<ScanSummary[]> {
  return request<ScanSummary[]>("/scan");
}

export function getScan(scanId: string): Promise<ScanResult> {
  return request<ScanResult>("/scan/" + scanId);
}

export function getDuplicates(scanId: string): Promise<DuplicateGroup[]> {
  return request<DuplicateGroup[]>("/scan/" + scanId + "/duplicates");
}

// ── Batch / Consolidate ──────────────────────────────────────────────────────

export function consolidateDryRun(
  scanId: string,
  fileIds: string[],
  label?: string,
): Promise<DryRunPreview> {
  return request<DryRunPreview>("/batch/consolidate", {
    method: "POST",
    body: JSON.stringify({ scan_id: scanId, file_ids: fileIds, label: label ?? null, dry_run: true }),
  });
}

export function consolidate(
  scanId: string,
  fileIds: string[],
  label?: string,
): Promise<BatchDetail> {
  return request<BatchDetail>("/batch/consolidate", {
    method: "POST",
    body: JSON.stringify({ scan_id: scanId, file_ids: fileIds, label: label ?? null, dry_run: false }),
  });
}

export function listBatches(scanId?: string): Promise<BatchSummary[]> {
  const qs = scanId ? "?scan_id=" + encodeURIComponent(scanId) : "";
  return request<BatchSummary[]>("/batch" + qs);
}

export function getBatch(batchId: string): Promise<BatchDetail> {
  return request<BatchDetail>("/batch/" + batchId);
}

export function revertBatch(batchId: string): Promise<BatchDetail> {
  return request<BatchDetail>("/batch/" + batchId + "/revert", { method: "POST" });
}

export function revertAction(actionId: string): Promise<BatchDetail> {
  return request<BatchDetail>("/action/" + actionId + "/revert", { method: "POST" });
}

// ── Health ───────────────────────────────────────────────────────────────────

export function health(): Promise<{ status: string }> {
  return request<{ status: string }>("/health");
}
