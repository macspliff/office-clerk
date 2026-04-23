/**
 * Native application menu.
 *
 * On macOS, apps are expected to have a proper menu bar — the first menu uses
 * the app's name and contains About/Preferences/Hide/Quit. Without this, the
 * dev build inherits Electron's defaults (labelled "Electron") which is not
 * acceptable for end users.
 *
 * On Windows/Linux we set a minimal menu (or null) — those platforms don't rely
 * on a global menu bar to the same extent.
 */

import { app, Menu, MenuItemConstructorOptions, shell } from "electron";

const isMac = process.platform === "darwin";

export function installAppMenu(): void {
  const appName = app.name || "Office Clerk";

  const template: MenuItemConstructorOptions[] = [
    // App menu (macOS only)
    ...(isMac
      ? ([
          {
            label: appName,
            submenu: [
              { role: "about" as const },
              { type: "separator" as const },
              { role: "services" as const },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ] as MenuItemConstructorOptions[])
      : []),

    // File menu — stays minimal in v1
    {
      label: "File",
      submenu: [isMac ? { role: "close" } : { role: "quit" }],
    },

    // Edit menu — critical so ⌘C/⌘V work inside the folder path display and any
    // future text inputs (Electron does NOT wire these up automatically on mac).
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        ...(isMac
          ? ([
              { role: "pasteAndMatchStyle" as const },
              { role: "delete" as const },
              { role: "selectAll" as const },
            ] as MenuItemConstructorOptions[])
          : ([
              { role: "delete" as const },
              { type: "separator" as const },
              { role: "selectAll" as const },
            ] as MenuItemConstructorOptions[])),
      ],
    },

    // View — devtools in dev, zoom, reload
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },

    // Window
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        ...(isMac
          ? ([
              { type: "separator" as const },
              { role: "front" as const },
              { type: "separator" as const },
              { role: "window" as const },
            ] as MenuItemConstructorOptions[])
          : ([{ role: "close" as const }] as MenuItemConstructorOptions[])),
      ],
    },

    // Help
    {
      role: "help",
      submenu: [
        {
          label: "Office Clerk on GitHub",
          click: async () => {
            // Placeholder — swap for the real repo URL when it's public.
            await shell.openExternal("https://github.com/");
          },
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
