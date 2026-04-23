/**
 * Electron main process.
 *
 * Responsibilities:
 *  - Spawn and supervise the bundled Python backend (packaged mode only).
 *  - Create the BrowserWindow with platform-native chrome.
 *  - Expose a narrow IPC surface (folder picker, theme, API base URL).
 *  - Install the native application menu.
 */

import { app, BrowserWindow, dialog, ipcMain, nativeTheme } from "electron";
import * as path from "path";
import { getApiBase, startBackend, stopBackend } from "./backend";
import { installAppMenu } from "./menu";

// Give the app a real name so the macOS menu bar shows "Office Clerk" instead of "Electron".
app.setName("Office Clerk");

const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL;
const isMac = process.platform === "darwin";

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: "Office Clerk",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1a1a1a" : "#f7f8fa",
    titleBarStyle: isMac ? "hiddenInset" : "default",
    trafficLightPosition: isMac ? { x: 14, y: 14 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (DEV_SERVER_URL) {
    win.loadURL(DEV_SERVER_URL);
    win.webContents.openDevTools({ mode: "detach" });
  } else {
    win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
}

function showFatalError(message: string): void {
  dialog.showErrorBox("Office Clerk could not start", message);
}

ipcMain.handle("dialog:pickFolder", async () => {
  const result = await dialog.showOpenDialog({
    properties: ["openDirectory"],
    title: "Choose a folder to scan",
    buttonLabel: "Scan this folder",
    message: "Pick a folder and Office Clerk will scan it for duplicates and near-matches.",
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

ipcMain.handle("theme:current", () => (nativeTheme.shouldUseDarkColors ? "dark" : "light"));

ipcMain.handle("backend:apiBase", () => getApiBase());

nativeTheme.on("updated", () => {
  const theme = nativeTheme.shouldUseDarkColors ? "dark" : "light";
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send("theme:changed", theme);
  }
});

app.whenReady().then(async () => {
  try {
    await startBackend();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[main] backend startup failed:", err);
    const hint = "If this is a development build, make sure the backend is running in a separate terminal.";
    showFatalError("The Office Clerk backend did not start.\n\n" + msg + "\n\n" + hint);
  }
  installAppMenu();
  createWindow();
});

app.on("before-quit", () => {
  stopBackend();
});

app.on("window-all-closed", () => {
  if (!isMac) app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
