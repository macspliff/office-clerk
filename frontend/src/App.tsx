import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActionOut,
  BatchDetail,
  BatchSummary,
  DryRunPreview,
  DuplicateGroup,
  FileOut,
  ScanResult,
  ScanSummary,
  consolidate,
  consolidateDryRun,
  getDuplicates,
  getScan,
  getBatch,
  listBatches,
  revertAction,
  revertBatch,
  startScan,
} from "./api";

// ── Constants ─────────────────────────────────────────────────────────────────

const POLL_MS = 1000;
type Tab = "scan" | "duplicates" | "history";
type Theme = "light" | "dark";

// ── Formatters ────────────────────────────────────────────────────────────────

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString();
}

function formatDateShort(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

// ── Theme hook ────────────────────────────────────────────────────────────────

function useTheme(): [Theme, (t: Theme | "system") => void] {
  const [theme, setTheme] = useState<Theme>("light");
  const [override, setOverride] = useState<Theme | "system">("system");

  useEffect(() => {
    let unsub: (() => void) | undefined;
    (async () => {
      if (!window.officeClerk) {
        const mq = window.matchMedia("(prefers-color-scheme: dark)");
        const apply = () => setTheme(mq.matches ? "dark" : "light");
        apply();
        mq.addEventListener("change", apply);
        unsub = () => mq.removeEventListener("change", apply);
        return;
      }
      setTheme(await window.officeClerk.getTheme());
      unsub = window.officeClerk.onThemeChanged((t) => setTheme(t));
    })();
    return () => unsub?.();
  }, []);

  useEffect(() => {
    const applied = override === "system" ? theme : override;
    document.documentElement.setAttribute("data-theme", applied);
  }, [theme, override]);

  return [override === "system" ? theme : override, setOverride];
}

// ── Status badge ──────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  const cls = ["running","completed","failed","reverted","completed_with_errors","pristine","archived","pending"].includes(status)
    ? status : "unknown";
  return <span className={`badge ${cls}`}>{status.replace(/_/g, " ")}</span>;
}

// ── Scan Tab ──────────────────────────────────────────────────────────────────

interface ScanTabProps {
  folder: string | null;
  scan: ScanSummary | null;
  files: FileOut[];
  busy: boolean;
  onPickFolder: () => void;
  onStartScan: () => void;
  onGoToDuplicates: () => void;
}

function ScanTab({ folder, scan, files, busy, onPickFolder, onStartScan, onGoToDuplicates }: ScanTabProps) {
  return (
    <>
      <div className="toolbar">
        <button onClick={onPickFolder}>Choose folder&hellip;</button>
        <div className="folder" title={folder ?? ""}>{folder ?? "No folder selected"}</div>
        <button className="primary" onClick={onStartScan} disabled={!folder || busy}>
          {busy ? "Starting…" : "Start scan"}
        </button>
      </div>

      {scan && (
        <div className="status">
          <StatusBadge status={scan.status} />
          Scan {scan.id.slice(0, 8)} &middot; {scan.file_count} files
          {scan.completed_at ? ` · finished ${formatDate(scan.completed_at)}` : " · running…"}
          {scan.error ? ` · error: ${scan.error}` : ""}
          {scan.status === "completed" && (
            <button className="btn-sm ml-auto" onClick={onGoToDuplicates}>
              Find duplicates &rarr;
            </button>
          )}
        </div>
      )}

      <div className="results">
        {files.length === 0 ? (
          <div className="empty">
            {scan ? "Scan running — results will appear shortly." : "Choose a folder and start a scan."}
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Path</th>
                <th>Ext</th>
                <th className="num">Size</th>
                <th>Modified</th>
                <th>Status</th>
                <th>SHA256</th>
              </tr>
            </thead>
            <tbody>
              {files.map((f) => (
                <tr key={f.id} className={f.status !== "pristine" ? "row-dim" : ""}>
                  <td>{f.name}</td>
                  <td className="path" title={f.current_path ?? f.path}>{f.current_path ?? f.path}</td>
                  <td>{f.extension || "—"}</td>
                  <td className="num">{formatBytes(f.size)}</td>
                  <td>{formatDate(f.modified_at)}</td>
                  <td><StatusBadge status={f.status} /></td>
                  <td className="hash" title={f.hash ?? ""}>{f.hash ? `${f.hash.slice(0, 12)}…` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

// ── Duplicate Group Card ──────────────────────────────────────────────────────

interface GroupCardProps {
  group: DuplicateGroup;
  keeperId: string;
  onKeeperChange: (fileId: string) => void;
  onArchive: (group: DuplicateGroup, keeperId: string) => void;
  archiveBusy: boolean;
}

function GroupCard({ group, keeperId, onKeeperChange, onArchive, archiveBusy }: GroupCardProps) {
  const toArchive = group.files.filter((f) => f.id !== keeperId);
  const wasted = toArchive.reduce((s, f) => s + f.size, 0);

  return (
    <div className="dup-group">
      <div className="dup-group-header">
        <span className="dup-hash" title={group.hash}>{group.hash.slice(0, 16)}&hellip;</span>
        <span className="dup-meta">
          {group.files.length} copies &middot; {formatBytes(group.size)} each &middot;{" "}
          <span className="dup-wasted">{formatBytes(wasted)} wasted</span>
        </span>
        <button
          className="primary btn-sm"
          onClick={() => onArchive(group, keeperId)}
          disabled={archiveBusy || toArchive.length === 0}
        >
          Archive {toArchive.length} duplicate{toArchive.length !== 1 ? "s" : ""}
        </button>
      </div>

      <div className="dup-files">
        {group.files.map((f) => (
          <label
            key={f.id}
            className={`dup-file-row ${f.id === keeperId ? "keeper" : ""}`}
          >
            <input
              type="radio"
              name={`keeper-${group.hash}`}
              checked={f.id === keeperId}
              onChange={() => onKeeperChange(f.id)}
            />
            <span className="dup-file-name">{f.name}</span>
            <span className="dup-file-path" title={f.current_path ?? f.path}>
              {f.current_path ?? f.path}
            </span>
            {f.id === keeperId && <span className="keep-badge">keep</span>}
          </label>
        ))}
      </div>
    </div>
  );
}

// ── Dry-Run Confirm Panel ─────────────────────────────────────────────────────

interface ConfirmPanelProps {
  preview: DryRunPreview;
  onConfirm: () => void;
  onCancel: () => void;
  busy: boolean;
}

function ConfirmPanel({ preview, onConfirm, onCancel, busy }: ConfirmPanelProps) {
  return (
    <div className="confirm-overlay">
      <div className="confirm-panel">
        <div className="confirm-header">
          <h2>Confirm archive</h2>
          <p className="confirm-sub">
            {preview.total_files} file{preview.total_files !== 1 ? "s" : ""} (
            {formatBytes(preview.total_bytes)}) will be moved to the archive folder.
            <br />
            <strong>No data will be deleted</strong> &mdash; you can restore any file from History.
          </p>
        </div>

        <div className="confirm-file-list">
          {preview.actions.map((a) => (
            <div key={a.file_id} className="confirm-file-row">
              <span className="confirm-file-name">{a.name}</span>
              <span className="confirm-arrow">&rarr;</span>
              <span className="confirm-dest" title={a.archive_path}>
                {a.archive_path.split(/[\\/]/).slice(-3).join("/")}
              </span>
            </div>
          ))}
        </div>

        <div className="confirm-actions">
          <button onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="primary" onClick={onConfirm} disabled={busy}>
            {busy ? "Archiving…" : `Confirm — archive ${preview.total_files} file${preview.total_files !== 1 ? "s" : ""}`}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Result Panel ──────────────────────────────────────────────────────────────

interface ResultPanelProps {
  detail: BatchDetail;
  onDismiss: () => void;
  onGoToHistory: () => void;
}

function ResultPanel({ detail, onDismiss, onGoToHistory }: ResultPanelProps) {
  const { batch, actions } = detail;
  const successes = actions.filter((a) => a.status === "success").length;
  const failures  = actions.filter((a) => a.status === "failed").length;
  const isGood = failures === 0;

  return (
    <div className="result-panel">
      <div className={`result-banner ${isGood ? "ok" : "warn"}`}>
        {isGood ? "✓" : "⚠"}{" "}
        {successes > 0 && `${successes} file${successes !== 1 ? "s" : ""} archived`}
        {failures > 0 && ` · ${failures} failed`}
        {batch.status === "completed_with_errors" && " (partial success)"}
      </div>

      <div className="result-actions-row">
        <button className="btn-sm" onClick={onGoToHistory}>View in History &rarr;</button>
        <button className="btn-sm" onClick={onDismiss}>Dismiss</button>
      </div>

      <div className="result-file-list">
        {actions.map((a) => (
          <div key={a.id} className={`result-file-row ${a.status}`}>
            <span className="result-status-icon">{a.status === "success" ? "✓" : "✗"}</span>
            <span className="result-file-name">{a.original_path.split(/[\\/]/).pop()}</span>
            {a.error && <span className="result-error">{a.error}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Duplicates Tab ────────────────────────────────────────────────────────────

interface DuplicatesTabProps {
  scan: ScanSummary | null;
  onGoToHistory: () => void;
  onReloadScan: () => void;
}

function DuplicatesTab({ scan, onGoToHistory, onReloadScan }: DuplicatesTabProps) {
  const [groups, setGroups]               = useState<DuplicateGroup[]>([]);
  const [keepers, setKeepers]             = useState<Record<string, string>>({});
  const [loading, setLoading]             = useState(false);
  const [error, setError]                 = useState<string | null>(null);
  const [preview, setPreview]             = useState<DryRunPreview | null>(null);
  const [previewBusy, setPreviewBusy]     = useState(false);
  const [pendingGroup, setPendingGroup]   = useState<{ group: DuplicateGroup; keeperId: string } | null>(null);
  const [result, setResult]               = useState<BatchDetail | null>(null);

  const loadDuplicates = useCallback(async (scanId: string) => {
    setLoading(true);
    setError(null);
    setResult(null);
    setPreview(null);
    setPendingGroup(null);
    try {
      const data = await getDuplicates(scanId);
      setGroups(data);
      const defaults: Record<string, string> = {};
      for (const g of data) defaults[g.hash] = g.keeper_id;
      setKeepers(defaults);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (scan?.status === "completed") {
      loadDuplicates(scan.id);
    } else {
      setGroups([]);
    }
  }, [scan?.id, scan?.status, loadDuplicates]);

  const handleArchiveClick = async (group: DuplicateGroup, keeperId: string) => {
    if (!scan) return;
    const fileIds = group.files.filter((f) => f.id !== keeperId).map((f) => f.id);
    if (fileIds.length === 0) return;
    setPreviewBusy(true);
    setError(null);
    try {
      const prev = await consolidateDryRun(scan.id, fileIds, `Duplicates of ${group.hash.slice(0, 8)}`);
      setPreview(prev);
      setPendingGroup({ group, keeperId });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleConfirm = async () => {
    if (!scan || !pendingGroup) return;
    const { group, keeperId } = pendingGroup;
    const fileIds = group.files.filter((f) => f.id !== keeperId).map((f) => f.id);
    setPreviewBusy(true);
    try {
      const detail = await consolidate(scan.id, fileIds, `Duplicates of ${group.hash.slice(0, 8)}`);
      setPreview(null);
      setPendingGroup(null);
      setResult(detail);
      await loadDuplicates(scan.id);
      onReloadScan();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPreview(null);
      setPendingGroup(null);
    } finally {
      setPreviewBusy(false);
    }
  };

  if (!scan) {
    return <div className="results"><div className="empty">Run a scan first, then come back here to review duplicates.</div></div>;
  }
  if (scan.status === "running") {
    return <div className="results"><div className="empty">Scan is still running &mdash; duplicate analysis will be available when it completes.</div></div>;
  }
  if (loading) {
    return <div className="results"><div className="empty">Analysing duplicates&hellip;</div></div>;
  }

  return (
    <div className="results">
      {error && <div className="error">{error}</div>}

      {result && (
        <ResultPanel
          detail={result}
          onDismiss={() => setResult(null)}
          onGoToHistory={onGoToHistory}
        />
      )}

      {groups.length === 0 ? (
        <div className="empty">No exact duplicates found in this scan.</div>
      ) : (
        <>
          <div className="dup-summary">
            {groups.length} duplicate group{groups.length !== 1 ? "s" : ""} &middot;{" "}
            {formatBytes(groups.reduce((s, g) => s + g.size * (g.files.length - 1), 0))} reclaimable
          </div>
          {groups.map((g) => (
            <GroupCard
              key={g.hash}
              group={g}
              keeperId={keepers[g.hash] ?? g.keeper_id}
              onKeeperChange={(id) => setKeepers((prev) => ({ ...prev, [g.hash]: id }))}
              onArchive={handleArchiveClick}
              archiveBusy={previewBusy}
            />
          ))}
        </>
      )}

      {preview && pendingGroup && (
        <ConfirmPanel
          preview={preview}
          onConfirm={handleConfirm}
          onCancel={() => { setPreview(null); setPendingGroup(null); }}
          busy={previewBusy}
        />
      )}
    </div>
  );
}

// ── Action Log Row ────────────────────────────────────────────────────────────

interface ActionRowProps {
  action: ActionOut;
  onRevertAction: (actionId: string) => void;
  reverting: boolean;
}

function ActionRow({ action, onRevertAction, reverting }: ActionRowProps) {
  const fileName = action.original_path.split(/[\\/]/).pop() ?? action.original_path;
  const canRevert = action.status === "success";

  return (
    <div className={`action-row ${action.status}`}>
      <span className="action-icon">
        {action.status === "success" ? "✓" : action.status === "reverted" ? "↩" : "✗"}
      </span>
      <span className="action-file" title={action.original_path}>{fileName}</span>
      <StatusBadge status={action.status} />
      {action.error && <span className="action-error" title={action.error}>{action.error}</span>}
      <span className="spacer" />
      {canRevert && (
        <button
          className="btn-sm btn-danger"
          onClick={() => onRevertAction(action.id)}
          disabled={reverting}
          title="Restore this single file to its original location"
        >
          Restore file
        </button>
      )}
    </div>
  );
}

// ── Batch Row ─────────────────────────────────────────────────────────────────

interface BatchRowProps {
  batch: BatchSummary;
  onRevertBatch: (batchId: string) => void;
  reverting: boolean;
}

function BatchRow({ batch, onRevertBatch, reverting }: BatchRowProps) {
  const [expanded, setExpanded]           = useState(false);
  const [detail, setDetail]               = useState<BatchDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [actionReverting, setActionReverting] = useState<string | null>(null);

  const canRevert = batch.kind === "consolidate" && batch.status === "completed";
  const isRevert  = batch.kind === "revert";

  const handleExpand = async () => {
    if (!expanded && !detail) {
      setLoadingDetail(true);
      try {
        const d = await getBatch(batch.id);
        setDetail(d);
      } catch { /* ignore */ }
      finally { setLoadingDetail(false); }
    }
    setExpanded((v) => !v);
  };

  const handleRevertAction = async (actionId: string) => {
    setActionReverting(actionId);
    try {
      await revertAction(actionId);
      const d = await getBatch(batch.id);
      setDetail(d);
    } catch { /* ignore */ }
    finally { setActionReverting(null); }
  };

  return (
    <div className="batch-row">
      <div className="batch-summary-row">
        <button className="expand-btn" onClick={handleExpand}>
          {expanded ? "▾" : "▸"}
        </button>
        <span className={`batch-kind-tag ${isRevert ? "revert" : "consolidate"}`}>
          {isRevert ? "↩ revert" : "⬇ archive"}
        </span>
        <span className="batch-label">{batch.label ?? batch.id.slice(0, 8)}</span>
        <StatusBadge status={batch.status} />
        <span className="batch-counts">{batch.success_count}/{batch.action_count} files</span>
        <span className="batch-date">{formatDateShort(batch.started_at)}</span>
        <span className="spacer" />
        {canRevert && (
          <button
            className="btn-sm btn-danger"
            onClick={() => onRevertBatch(batch.id)}
            disabled={reverting}
            title="Undo this entire batch — all archived files will be restored to their original locations"
          >
            Undo batch
          </button>
        )}
      </div>

      {batch.error && <div className="batch-error">{batch.error}</div>}

      {expanded && (
        <div className="batch-detail">
          {loadingDetail && <div className="action-loading">Loading&hellip;</div>}
          {detail?.actions.map((a) => (
            <ActionRow
              key={a.id}
              action={a}
              onRevertAction={handleRevertAction}
              reverting={actionReverting === a.id}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ── History Tab ───────────────────────────────────────────────────────────────

interface HistoryTabProps {
  scan: ScanSummary | null;
}

function HistoryTab({ scan }: HistoryTabProps) {
  const [batches, setBatches]           = useState<BatchSummary[]>([]);
  const [loading, setLoading]           = useState(false);
  const [error, setError]               = useState<string | null>(null);
  const [revertingId, setRevertingId]   = useState<string | null>(null);
  const [revertResult, setRevertResult] = useState<BatchDetail | null>(null);

  const loadBatches = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listBatches(scan?.id);
      setBatches(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [scan?.id]);

  useEffect(() => { loadBatches(); }, [loadBatches]);

  const handleRevertBatch = async (batchId: string) => {
    setRevertingId(batchId);
    setError(null);
    setRevertResult(null);
    try {
      const detail = await revertBatch(batchId);
      setRevertResult(detail);
      await loadBatches();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRevertingId(null);
    }
  };

  return (
    <div className="results">
      {error && <div className="error">{error}</div>}

      {revertResult && (
        <div
          className={`result-banner ${revertResult.batch.status === "completed" ? "ok" : "warn"}`}
          style={{ marginBottom: 12, padding: "10px 16px", borderRadius: 8 }}
        >
          {revertResult.batch.status === "completed"
            ? `✓ Batch reverted — ${revertResult.batch.success_count} file${revertResult.batch.success_count !== 1 ? "s" : ""} restored`
            : `⚠ Partial revert — ${revertResult.batch.error ?? "some files could not be restored"}`}
          <button className="btn-sm" style={{ marginLeft: 12 }} onClick={() => setRevertResult(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className="history-header">
        <span className="history-title">
          {scan ? `Batches for scan ${scan.id.slice(0, 8)}` : "All batches"}
        </span>
        <button className="btn-sm" onClick={loadBatches} disabled={loading}>
          {loading ? "Loading…" : "↻ Refresh"}
        </button>
      </div>

      {batches.length === 0 && !loading ? (
        <div className="empty">No batches yet. Archive some duplicates to see them here.</div>
      ) : (
        <div className="batch-list">
          {batches.map((b) => (
            <BatchRow
              key={b.id}
              batch={b}
              onRevertBatch={handleRevertBatch}
              reverting={revertingId === b.id}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ── Root App ──────────────────────────────────────────────────────────────────

export function App() {
  const [folder, setFolder]               = useState<string | null>(null);
  const [scan, setScan]                   = useState<ScanSummary | null>(null);
  const [files, setFiles]                 = useState<FileOut[]>([]);
  const [globalError, setGlobalError]     = useState<string | null>(null);
  const [busy, setBusy]                   = useState(false);
  const [activeTab, setActiveTab]         = useState<Tab>("scan");
  const [theme, setThemeOverride]         = useTheme();
  const pollRef = useRef<number | null>(null);

  const clearPoll = () => {
    if (pollRef.current !== null) { window.clearInterval(pollRef.current); pollRef.current = null; }
  };

  const pollScan = useCallback(async (scanId: string) => {
    try {
      const result: ScanResult = await getScan(scanId);
      setScan(result.scan);
      setFiles(result.files);
      if (result.scan.status !== "running") clearPoll();
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      clearPoll();
    }
  }, []);

  const reloadScan = useCallback(async () => {
    if (!scan?.id) return;
    try {
      const result = await getScan(scan.id);
      setScan(result.scan);
      setFiles(result.files);
    } catch { /* silent */ }
  }, [scan?.id]);

  useEffect(() => () => clearPoll(), []);

  const onPickFolder = async () => {
    setGlobalError(null);
    if (!window.officeClerk) {
      setGlobalError("Run inside the Electron window to use the folder picker.");
      return;
    }
    try {
      const chosen = await window.officeClerk.pickFolder();
      if (chosen) setFolder(chosen);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  };

  const onStartScan = async () => {
    if (!folder) return;
    setGlobalError(null);
    setBusy(true);
    setFiles([]);
    setScan(null);
    setActiveTab("scan");
    clearPoll();
    try {
      const summary = await startScan([folder]);
      setScan(summary);
      pollRef.current = window.setInterval(() => pollScan(summary.id), POLL_MS);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const nextTheme: Theme = theme === "dark" ? "light" : "dark";
  const scanDone = scan?.status === "completed";

  return (
    <div className="app">
      <header>
        <h1>Office Clerk</h1>
        <span className="tag">v0.2.0</span>
        <div className="spacer" />
        <button
          className="theme-toggle"
          onClick={() => setThemeOverride(nextTheme)}
          title={`Switch to ${nextTheme} mode`}
        >
          {theme === "dark" ? "☀ Light" : "☾ Dark"}
        </button>
      </header>

      <div className="tabs">
        <button
          className={`tab ${activeTab === "scan" ? "active" : ""}`}
          onClick={() => setActiveTab("scan")}
        >
          Scan
          {scan && <span className="tab-count">{scan.file_count}</span>}
        </button>
        <button
          className={`tab ${activeTab === "duplicates" ? "active" : ""}`}
          onClick={() => setActiveTab("duplicates")}
          disabled={!scanDone}
          title={!scanDone ? "Run a scan first" : undefined}
        >
          Duplicates
        </button>
        <button
          className={`tab ${activeTab === "history" ? "active" : ""}`}
          onClick={() => setActiveTab("history")}
        >
          History
        </button>
      </div>

      {globalError && <div className="error">{globalError}</div>}

      {activeTab === "scan" && (
        <ScanTab
          folder={folder}
          scan={scan}
          files={files}
          busy={busy}
          onPickFolder={onPickFolder}
          onStartScan={onStartScan}
          onGoToDuplicates={() => setActiveTab("duplicates")}
        />
      )}

      {activeTab === "duplicates" && (
        <DuplicatesTab
          scan={scan}
          onGoToHistory={() => setActiveTab("history")}
          onReloadScan={reloadScan}
        />
      )}

      {activeTab === "history" && (
        <HistoryTab scan={scan} />
      )}
    </div>
  );
}
