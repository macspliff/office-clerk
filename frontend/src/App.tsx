import { useCallback, useEffect, useRef, useState } from "react";
import { FileOut, ScanResult, ScanSummary, getScan, startScan } from "./api";

/** Polling interval (ms) used while a scan is still running. */
const POLL_MS = 1000;

type Theme = "light" | "dark";

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString();
}

/**
 * Sync `document.documentElement[data-theme]` with the system appearance and
 * live-update on OS theme changes (e.g., macOS System Settings → Appearance).
 * We also allow a manual override via the toggle in the header.
 */
function useTheme(): [Theme, (t: Theme | "system") => void] {
  const [theme, setTheme] = useState<Theme>("light");
  const [override, setOverride] = useState<Theme | "system">("system");

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    (async () => {
      // In the browser (no Electron), fall back to prefers-color-scheme.
      if (!window.officeClerk) {
        const mq = window.matchMedia("(prefers-color-scheme: dark)");
        const apply = () => setTheme(mq.matches ? "dark" : "light");
        apply();
        mq.addEventListener("change", apply);
        unsubscribe = () => mq.removeEventListener("change", apply);
        return;
      }
      const initial = await window.officeClerk.getTheme();
      setTheme(initial);
      unsubscribe = window.officeClerk.onThemeChanged((t) => setTheme(t));
    })();
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    const applied = override === "system" ? theme : override;
    document.documentElement.setAttribute("data-theme", applied);
  }, [theme, override]);

  return [override === "system" ? theme : override, setOverride];
}

export function App() {
  const [folder, setFolder] = useState<string | null>(null);
  const [scan, setScan] = useState<ScanSummary | null>(null);
  const [files, setFiles] = useState<FileOut[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [theme, setThemeOverride] = useTheme();
  const pollRef = useRef<number | null>(null);

  const clearPoll = () => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const pollScan = useCallback(async (scanId: string) => {
    try {
      const result: ScanResult = await getScan(scanId);
      setScan(result.scan);
      setFiles(result.files);
      if (result.scan.status !== "running") clearPoll();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      clearPoll();
    }
  }, []);

  useEffect(() => () => clearPoll(), []);

  const onPickFolder = async () => {
    setError(null);
    if (!window.officeClerk) {
      setError("This app must run inside the Electron window — the folder picker uses native OS dialogs. Close the browser tab and use the Electron window that `npm run dev` opens.");
      return;
    }
    try {
      const chosen = await window.officeClerk.pickFolder();
      if (chosen) setFolder(chosen);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const onStartScan = async () => {
    if (!folder) return;
    setError(null);
    setBusy(true);
    setFiles([]);
    try {
      const summary = await startScan([folder]);
      setScan(summary);
      clearPoll();
      pollRef.current = window.setInterval(() => pollScan(summary.id), POLL_MS);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const statusBadge = scan ? (
    <span className={`badge ${scan.status}`}>{scan.status}</span>
  ) : null;

  const nextTheme: Theme = theme === "dark" ? "light" : "dark";

  return (
    <div className="app">
      <header>
        <h1>Office Clerk</h1>
        <span className="tag">v0.1.0 · vertical slice</span>
        <div className="spacer" />
        <button
          className="theme-toggle"
          onClick={() => setThemeOverride(nextTheme)}
          title={`Switch to ${nextTheme} mode`}
        >
          {theme === "dark" ? "Light" : "Dark"}
        </button>
      </header>

      <div className="toolbar">
        <button onClick={onPickFolder}>Choose folder…</button>
        <div className="folder" title={folder ?? ""}>
          {folder ?? "No folder selected"}
        </div>
        <button className="primary" onClick={onStartScan} disabled={!folder || busy}>
          {busy ? "Starting…" : "Start scan"}
        </button>
      </div>

      {error && <div className="error">{error}</div>}

      {scan && (
        <div className="status">
          {statusBadge}
          Scan {scan.id.slice(0, 8)} · {scan.file_count} files · started{" "}
          {formatDate(scan.started_at)}
          {scan.completed_at ? ` · finished ${formatDate(scan.completed_at)}` : ""}
          {scan.error ? ` · error: ${scan.error}` : ""}
        </div>
      )}

      <div className="results">
        {files.length === 0 ? (
          <div className="empty">
            {scan ? "No files yet — scan may still be running." : "Choose a folder and start a scan to see results."}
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
                <th>SHA256</th>
              </tr>
            </thead>
            <tbody>
              {files.map((f) => (
                <tr key={f.id}>
                  <td>{f.name}</td>
                  <td className="path" title={f.path}>{f.path}</td>
                  <td>{f.extension || "—"}</td>
                  <td className="num">{formatBytes(f.size)}</td>
                  <td>{formatDate(f.modified_at)}</td>
                  <td className="hash" title={f.hash ?? ""}>
                    {f.hash ? `${f.hash.slice(0, 12)}…` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
