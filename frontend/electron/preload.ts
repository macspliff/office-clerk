/**
 * Preload script — runs in the renderer's isolated world.
 * Only exposes a narrow, typed surface via contextBridge.
 */

import { contextBridge, ipcRenderer } from "electron";

type Theme = "light" | "dark";

const api = {
  /** Open the OS folder picker and return the chosen absolute path, or null on cancel. */
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("dialog:pickFolder"),

  /** Current system appearance. */
  getTheme: (): Promise<Theme> => ipcRenderer.invoke("theme:current"),

  /** Subscribe to system-theme changes. Returns an unsubscribe function. */
  onThemeChanged: (handler: (theme: Theme) => void): (() => void) => {
    const listener = (_: unknown, theme: Theme) => handler(theme);
    ipcRenderer.on("theme:changed", listener);
    return () => ipcRenderer.removeListener("theme:changed", listener);
  },

  /**
   * Base URL of the Office Clerk backend. In dev this is hardcoded to :8765;
   * in packaged mode the Electron main process picks a free port and reports
   * it here so the renderer can reach the bundled backend.
   */
  getApiBase: (): Promise<string> => ipcRenderer.invoke("backend:apiBase"),
};

contextBridge.exposeInMainWorld("officeClerk", api);

export type OfficeClerkApi = typeof api;
