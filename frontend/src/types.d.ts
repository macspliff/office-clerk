/** Ambient types for the window.officeClerk bridge exposed by preload.ts. */

export {};

type Theme = "light" | "dark";

declare global {
  interface Window {
    officeClerk: {
      pickFolder: () => Promise<string | null>;
      getTheme: () => Promise<Theme>;
      onThemeChanged: (handler: (theme: Theme) => void) => () => void;
      getApiBase: () => Promise<string>;
    };
  }
}
