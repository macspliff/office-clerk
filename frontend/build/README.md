# Build resources

electron-builder pulls packaging assets from this folder. None are required for
an unsigned dev build, but adding them before shipping will make the installed
app look professional on both platforms.

## macOS (optional)

- `icon.icns` — macOS app icon (1024×1024, multi-resolution). Generate from a PNG with:
  ```bash
  # On macOS:
  mkdir MyIcon.iconset
  sips -z 16 16     source.png --out MyIcon.iconset/icon_16x16.png
  sips -z 32 32     source.png --out MyIcon.iconset/icon_16x16@2x.png
  sips -z 32 32     source.png --out MyIcon.iconset/icon_32x32.png
  sips -z 64 64     source.png --out MyIcon.iconset/icon_32x32@2x.png
  sips -z 128 128   source.png --out MyIcon.iconset/icon_128x128.png
  sips -z 256 256   source.png --out MyIcon.iconset/icon_128x128@2x.png
  sips -z 256 256   source.png --out MyIcon.iconset/icon_256x256.png
  sips -z 512 512   source.png --out MyIcon.iconset/icon_256x256@2x.png
  sips -z 512 512   source.png --out MyIcon.iconset/icon_512x512.png
  cp source.png             MyIcon.iconset/icon_512x512@2x.png
  iconutil -c icns MyIcon.iconset -o icon.icns
  ```
- `background.png` — DMG installer background (540×380 recommended).
- `entitlements.mac.plist` — only needed if you later enable the hardened runtime for notarization.

## Windows (optional)

- `icon.ico` — Windows app + installer icon. Multi-resolution ICO containing at
  least 16×16, 32×32, 48×48, 256×256. Generate from a 256×256 PNG with ImageMagick:
  ```powershell
  magick convert source-256.png -define icon:auto-resize=16,32,48,64,128,256 icon.ico
  ```
  Or use an online PNG→ICO converter. electron-builder will use this for both
  the `.exe` inside the installed app and the NSIS installer itself.
- `installerIcon.ico` / `uninstallerIcon.ico` — optional overrides for the
  installer UI. If absent, `icon.ico` is used for both.
- `installerHeader.bmp` (150×57) and `installerSidebar.bmp` (164×314) —
  classic NSIS wizard graphics. Skip these for a clean modern installer.

Without these, electron-builder uses defaults (generic Electron icon, plain
installer UI). The packaged app still functions; it just looks generic.
