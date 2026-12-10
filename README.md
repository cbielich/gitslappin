# GitSlappin

A local, GitKraken-style git GUI. A Node server listens on 127.0.0.1 and the UI opens in a browser app window.

## Features
- History graph, diff viewer, staging (file, hunk and line), commit, branches, merge, rebase, stash, undo/redo, cherry-pick, revert, tags, three-pane merge tool.
- Clone (shallow, sparse) and Create a repo, with .gitignore templates and licenses.
- Add Remote, push/delete tags, ahead/behind badges, auto-fetch (Preferences, default 1 minute, no prune).
- Ignore and Ignore and Stop Tracking from the file menu.
- History rewriting: Update Message, Squash, Interactive Rebase (Pick/Reword/Squash/Drop), Drop/Move commits, multi cherry-pick. A rebase is not undoable.
- Viewing: compare commits, File History and Blame, Hide/Solo branches.
- Drag a branch onto another for Merge, Rebase or Push; full keyboard shortcuts (Ctrl+/ lists them); command palette (Ctrl+P); working menu bar.
- Right-click a file in a commit's file list: File History, File Blame, external diff tool, external editor, default program, Show in folder, Copy file path, Edit file (in-app editor, also via Edit in Working Directory on a commit diff), Delete file (moved to a trash folder inside .git, undoable) and Restore file from this commit. The diff tool, editor, default-program and Show in folder items are desktop only (hidden in Docker).
- In-app terminal panel (Terminal button or Ctrl+`). Security: local only. It needs Windows or macOS, the server bound to 127.0.0.1 and a one-time ticket over a WebSocket, and it is always off in Docker.

## Requirements
- Node 24
- git 2.26 or newer (the server checks this at startup)
- Microsoft Edge or Google Chrome (Windows)
- Details per system: [Running on Windows](#running-on-windows), [Running on macOS](#running-on-macos)

## Use
```
npm install
npm start                      # builds the client if needed, starts the server, opens the app window
npm run install-shortcut       # Windows: creates GitSlappin.lnk on the Desktop and in the Start menu; macOS: creates ~/Applications/GitSlappin.app
npm run install-shortcut -- --dry-run   # prints the plan as JSON, writes nothing
npm run dev                    # development servers
npm run build                  # build shared, client and server checks
```

## Running on Windows
Requirements:
- git 2.26 or newer: [Git for Windows](https://git-scm.com), with its folder on `PATH`.
- Node 24, with `node` on `PATH` (the shortcut starts `node` by name).
- Microsoft Edge or Google Chrome in its standard install folder, for the app window. Edge is used when both are installed. Without one of them no window opens; `npm start` prints the address to open yourself.

Install:
```
git clone <this repo>
cd gitslappin
npm install
npm run install-shortcut       # creates GitSlappin.lnk on the Desktop and in the Start menu
```
`npm run build` is not needed first: `npm start` (which the shortcut runs) builds the client itself when `client/dist` is missing or older than its sources, and the server runs from source. Run `npm run build` only if you want the type checks. The first launch is slower because of that client build.

- Start it from the Desktop shortcut or the Start menu. It starts the server hidden (no console window) and opens the app window. Starting it again while it is running opens another window on the same server.
- Closing the window stops the server about 10 seconds later.
- The hidden start keeps no log. If the shortcut does nothing, run `npm start` in a terminal in the clone to see the error.
- The shortcut remembers the folder of the clone it was made from. If you move the clone, run `npm run install-shortcut` again. The script refuses to overwrite a `GitSlappin.lnk` that points at a different folder, and writes nothing in that case. Use `npm run install-shortcut -- --dry-run` to see the plan first.
- In-app terminal: Windows PowerShell, or Git Bash when `%ProgramFiles%\Git\bin\bash.exe` exists. If `node-pty` cannot load, the terminal is simply off and everything else works.
- External editor: set `GITSLAPPIN_EDITOR` to the absolute path of an `.exe` (`.cmd`/`.bat` are refused). Empty or `code` = VS Code from its standard install folders.
- "Show in folder" and "Open in default program" open File Explorer; the terminal button opens a Windows PowerShell window in the repo.
- Data (recent repos, tabs, preferences) lives in `%APPDATA%\GitSlappin`. Override with `GITSLAPPIN_DATA_DIR`.

## Running on macOS
GitSlappin runs natively on a Mac. Nothing is signed or notarized and the `.app` is generated on your Mac, never downloaded.

Requirements:
- git 2.26 or newer: Xcode Command Line Tools (`xcode-select --install`) or Homebrew git.
- Node 24 (same as Windows).
- Microsoft Edge, Google Chrome or Brave (in `/Applications` or `~/Applications`) for the app window. Without one, GitSlappin opens in your default browser instead, and the `?token=` link then stays in that browser's history.

Install:
```
git clone <this repo>
cd gitslappin
npm install
npm run install-shortcut       # creates ~/Applications/GitSlappin.app
```
`npm run build` is not needed first: `npm start` (which the app runs) builds the client itself when `client/dist` is missing or older than its sources, and the server runs from source. Run `npm run build` only if you want the type checks. The first launch is slower because of that client build.

- Start it by double-clicking `~/Applications/GitSlappin.app` or from Spotlight. If macOS blocks the first run (the app is unsigned), right-click it and choose Open.
- It starts the server in the background and writes its log to `~/Library/Logs/GitSlappin.log`.
- The app remembers the folder of the clone it was made from. If you move the clone, run `npm run install-shortcut` again. The script refuses to overwrite a `GitSlappin.app` made by a different clone, and writes nothing in that case. Use `npm run install-shortcut -- --dry-run` to see the plan first.
- In-app terminal: runs your login shell (`$SHELL`, falling back to `/bin/zsh`). It needs `node-pty` to build during `npm install` (Xcode Command Line Tools); if it cannot, the terminal is simply off and everything else works.
- External editor: set `GITSLAPPIN_EDITOR` to the absolute path of an `.app` or a program. Empty or `code` = Visual Studio Code in `/Applications` or `~/Applications`.
- "Show in folder", "Open in default program" and the terminal button open Finder and Terminal.app. Opening a file in its default program is refused for file types that run as a program (scripts, `.app`, installers and similar).
- Data (recent repos, tabs, preferences) lives in `~/.gitslappin`. Override with `GITSLAPPIN_DATA_DIR`.
- Docker on a Mac: `cp .env.example .env`, then set `REPOS_DIR=/Users/<you>/repos` and `SSH_DIR=/Users/<you>/.ssh` (see [Run with Docker](#run-with-docker) for the SSH folder advice). Set `GITSLAPPIN_AUTOCRLF=input`, the usual value on a Mac.
- Not verified on real hardware yet: this was built and unit-tested from Windows, so the first install on a Mac is the real test. Please report what breaks.

## Run with Docker
Optional second way to run GitSlappin. Native `npm start` is unchanged.
```
copy .env.example .env         # then edit .env (never commit it)
docker compose up -d --build
```
Open `http://127.0.0.1:<GITSLAPPIN_PORT>/?token=<your token>` (the startup log prints the URL without the token). The port is published on 127.0.0.1 only.
- Token: at least 32 characters; the `.env.example` placeholder is refused. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. That prints to the terminal only; it writes no file, so paste it into `.env` yourself.
- `/repos` inside the container is your `REPOS_DIR` folder mounted **read-write**. GitSlappin's own git commands (including discard and reset) change those files for real.
- autocrlf: set `GITSLAPPIN_AUTOCRLF` to your Windows value (`git config --global core.autocrlf`). If empty, git's default applies.
- HTTPS credentials are not supported in Docker (no credential manager). Use SSH remotes (keys `id_*` and `known_hosts` from `SSH_DIR` are copied into the container; your ssh `config` is not, and `known_hosts` must list the host), or run natively.
- Passphrase-protected SSH keys do not work in Docker (there is no agent and no prompt). The whole `SSH_DIR` folder is visible inside the container, including to repo hooks, so point `SSH_DIR` at a dedicated folder that holds only the key(s) and `known_hosts` you want GitSlappin to use, not your whole `~/.ssh`.
- Repo hooks are the main residual risk: they run as the container user with network access and the copied SSH keys. Only open repos you trust. The token is removed from the environment of git and hooks.
- `docker inspect` shows the container's environment, including `GITSLAPPIN_TOKEN`. Anyone who can run docker on this machine can read it.
- Another folder: only folders under `/repos` can be opened. Mount it as a sub-folder in `docker-compose.yml`, e.g. add `- type: bind` with `source: D:/work` and `target: /repos/work`, or set `REPOS_DIR` to a parent folder. To allow roots elsewhere, set `GITSLAPPIN_REPO_ROOTS` to several folders separated by `;`.
- Windows paths: in Docker you can type or paste a Windows path such as `C:\repos\demo` into Open; compose sets `GITSLAPPIN_PATH_MAP` (`<REPOS_DIR>=/repos`) so it is translated to `/repos/demo`. A drive path outside the mapped folders is refused, and the mapping never widens `GITSLAPPIN_REPO_ROOTS`.
- Browse: the Open screen has a "Browse" button that lists folders so you don't have to type a path. In Docker it only shows folders under the mounted `REPOS_DIR`.
- Auto-refresh: repo state (changes, branches, current commit) refreshes on its own when files or refs change outside GitSlappin. Set `GITSLAPPIN_WATCH=events` (default) or `poll`; Docker uses `poll`.
- Settings and recent repos live in the `gitslappin-data` volume.

## Tests
```
npx vitest run
npx playwright test --reporter=line
npm run test:docker            # builds the image and runs a smoke test; skips when docker is not available
```
Playwright uses Edge (`channel: 'msedge'`) and builds first (`npm run build`). Fixture repos are created only under the system temp folder (`gitslappin-tests`).

## Data
Recent repos, open tabs, preferences and the single-instance lock live in `%APPDATA%\GitSlappin` (on a Mac, `~/.gitslappin`). On the first start after the rename from GitGit, recent.json, tabs.json and prefs.json are copied (never moved) from `%APPDATA%\GitGit` when the new folder does not exist yet. Environment variables:
- `GITSLAPPIN_DATA_DIR` - data folder
- `GITSLAPPIN_PORT` - port (default 4417)
- `GITSLAPPIN_TOKEN` - access token (default: random per launch)
- `GITSLAPPIN_NO_OPEN=1` - do not open a window (also turns off auto-exit)
- `GITSLAPPIN_BIND` - `127.0.0.1` (default) or `0.0.0.0` (Docker only; needs `GITSLAPPIN_NO_OPEN=1` and a token of 32+ characters)
- `GITSLAPPIN_REPO_ROOTS` - when set, only repos under these folders (separated by `;`) can be opened
- `GITSLAPPIN_WATCH` - `events` (default) or `poll`; how repo changes are detected for auto-refresh (Docker compose sets `poll`)
- `GITSLAPPIN_PATH_MAP` - Docker only: `host=container` pairs (separated by `;`) used to translate Windows paths typed into Open
- `GITSLAPPIN_EDITOR` - editor for "Open in external editor": empty or `code` = VS Code (`Code.exe` from its standard install folders), otherwise an absolute path to an `.exe` (`.cmd`/`.bat` are refused). On macOS: empty or `code` = Visual Studio Code, otherwise the absolute path of an `.app` or program

## Security model
- The server binds to 127.0.0.1 only.
- Every API call needs the per-launch token (`X-GitSlappin-Token` header); the page moves it from the URL into sessionStorage.
- Git runs only through one runner with validated paths and names, and the token is stripped from git's environment.
