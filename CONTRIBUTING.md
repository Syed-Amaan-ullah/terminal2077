# Contributing to Terminal 2077

Follow the [local setup in the README](README.md) to run the Windows app. Native shell, clipboard, and system features need the Tauri desktop window.

Before submitting a change, run the checks from the repository root.

```powershell
npm.cmd run build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo check --manifest-path src-tauri/Cargo.toml --locked
```

For changes that affect the desktop interface, open the Tauri app and exercise the affected flow. Include your Windows version, reproduction steps, and test results when reporting a bug. Remove credentials and private terminal output from logs and screenshots.

Before publishing an updated Windows x64 checkout, rebuild both launchers at the repository root. Close any windows running either launcher before replacing the files.

```powershell
npm.cmd run tauri build -- --no-bundle
Copy-Item -LiteralPath .\src-tauri\target\release\terminal-2077.exe -Destination .\terminal2077.exe
Copy-Item -LiteralPath .\src-tauri\target\release\terminal-2077.exe -Destination .\cmd2077.exe
```
