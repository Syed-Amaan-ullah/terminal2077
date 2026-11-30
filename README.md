# Terminal 2077

Terminal 2077 is a Windows terminal for working across projects. Open PowerShell, Command Prompt, or WSL in tabs, keep a shell next to its output or logs, and find local services, Git changes, and saved commands from the same window.

![Terminal 2077 running PowerShell and Command Prompt side by side in the Atlas demo project](screenshots/terminal-workspace.png)

## Get started

The bundled launchers run on **Windows x64 with Microsoft Edge WebView2**. Double-click either file to open the app. You can copy the executables to another folder and launch them there.

- [`terminal2077.exe`](terminal2077.exe) opens your preferred shell. PowerShell is the default.
- [`cmd2077.exe`](cmd2077.exe) opens a Command Prompt tab.

To use either command from any folder, run this once in **CMD**:

```bat
git clone "https://github.com/Syed-Amaan-ullah/terminal2077.git" Terminal2077 && call "Terminal2077\register-launchers.cmd"
```

The registrar copies the prebuilt launchers to `%LOCALAPPDATA%\Terminal2077\bin` and adds that folder to your user PATH. This takes no administrator access or build tools. If you already cloned the repo, run `register-launchers.cmd` in the checkout.

Open a fresh CMD or PowerShell window and type `terminal2077` or `cmd2077`. The app starts in the current folder, even when Terminal 2077 is closed. If a new terminal tab still uses the old PATH, close and reopen the terminal application.

## Terminal and projects

- **Native shells.** PowerShell, Command Prompt, and WSL run through Windows ConPTY. The underlying shell supplies its commands, completion, and interactive behavior. WSL requires an installed distribution.
- **Tabs and splits.** Rename tabs, resize splits, switch between side-by-side and stacked layouts, and change a pane's shell in its current folder. Each tab can hold two independent panes. The app sets no total pane cap. Focus Mode gives the terminal more room.
- **Named projects.** Save a folder once and open separate CMD or PowerShell tabs in it. The project also links to its Git view and saved history.
- **History and snippets.** Search saved transcripts or the separate command index for PowerShell and CMD. Delete a session's transcript and commands together. Save, edit, and copy named snippets.
- **Copy on select.** Highlight a prompt, command, or output. The full selection goes to the clipboard and a brief preview shows what was copied. This is on by default and can be disabled in Terminal preferences.
- **Session restoration.** Turn on **Restore terminal sessions** to reopen local tabs and splits with their last reported directories. The app starts fresh shells. Reopen remote sessions and development servers when you need them.
- **Preferences.** Set the default shell, font, size, cursor shape, and cursor blinking.

## Command Centre and tools

![Command Centre showing system metrics, project launch buttons, and recent commits from a demo repo](screenshots/command-centre.png)

- **Home.** See system metrics, recent commits, saved projects, open terminals, local Docker status, and detected development listeners. Open VS Code, visit a localhost port, or run a development command in a project terminal.
- **Git.** Inspect the current branch, upstream status, recent commits, and staged or working-tree diffs. Requires Git on PATH.
- **System.** Track CPU, memory, storage, uptime, and network throughput. Supported NVIDIA cards expose GPU usage, temperature, and VRAM through `nvidia-smi`.
- **Processes and ports.** Search running processes and local TCP or UDP ports, inspect ownership, save favorite ports, and open localhost links. Ending a process requires confirmation.
- **Network Intelligence.** Inspect adapter addresses, traffic graphs, active TCP connections, and Windows IP configuration. Measure TCP connection time to a local port.
- **Docker.** Inspect local containers, logs, resource usage, images, volumes, and networks. Start, stop, or restart a container, or open its shell. Requires Docker CLI and the local Windows engine.
- **SSH and SFTP.** Save connection profiles and open interactive sessions with Windows OpenSSH. Browse remote directories using an existing host trust and key or agent authentication. Interactive SFTP handles file transfers.
- **Themes and plugins.** Preview and apply themes, import JSON, or load an HTTPS catalog. Plugins add shortcuts to built-in views and request that permission during installation.

## Natural mode

Open **Natural mode** from the terminal toolbar or choose **Describe a task** in the command palette. It works in a selected local folder and handles common tasks without an AI model.

![Natural mode with a request to create a folder in the Atlas demo project](screenshots/natural-mode.png)

```text
create backend
open backend
touch app.py
list
back
find all Python files larger than 10MB
port 3000
ip
```

Familiar commands such as `mkdir`, `cd`, `dir`, `ls`, `cat`, and `ipconfig` also work in Natural mode. Use phrases such as `go inside it` or `rename the previous file to main.py` to refer to recent actions. **Teach a shortcut** saves a multi-step phrase for reuse.

Read-only actions can run immediately. File changes ask for review by default. Deletions, multi-step workflows, AI plans, and shell launches always require approval. Local file actions stay inside the chosen folder.

The optional **AI plan** mode uses a local Ollama model to map requests to supported actions. The separate **AI Assistant** answers questions using Ollama, OpenAI, Groq, or a custom HTTPS Chat Completions provider. It sends the conversation and any diagnostics you choose to include. Chat and API keys are held in the app window.

## Keyboard shortcuts

- `Ctrl+Shift+P` opens the command palette inside the app.
- `Ctrl+Space` opens the palette while the app is running. Windows registration falls back to `Ctrl+Shift+Space` if needed.
- `Ctrl+Shift+T` opens a tab.
- `Ctrl+Shift+D` splits side by side. `Ctrl+Shift+E` stacks panes.
- `Ctrl+Shift+W` closes the active pane.
- `Ctrl+Shift+C` and `Ctrl+Shift+V` copy and paste.
- `F11` toggles Focus Mode.

## Build from source

Install Node.js 22.12 or later, Rust 1.85 or later with the MSVC toolchain, Microsoft C++ Build Tools with the Desktop development with C++ workload, and Microsoft Edge WebView2.

```powershell
npm.cmd ci
npm.cmd run tauri dev
```

The desktop app uses Tauri and Rust for native integrations and React, TypeScript, Vite, and xterm.js for the interface. `npm.cmd run dev` starts the browser preview. Launch Tauri to use the native tools.

```powershell
npm.cmd run build
cargo test --manifest-path src-tauri/Cargo.toml --locked
npm.cmd run tauri build
```

The Tauri build is configured to package a Windows NSIS installer. To build and register the launchers from local source, run `npm.cmd run install:launcher`.

See the [contribution guide](CONTRIBUTING.md) for the release executable workflow and the [roadmap](ROADMAP.md) for planned work.
