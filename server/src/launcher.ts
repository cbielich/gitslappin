import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, posix } from 'node:path';

/*
 * The app window (phase 12): the first browser found, in this order: Edge (x86, then x64), then Chrome (Program Files,
 * x86, LOCALAPPDATA). Opened with --app and a profile folder of its own inside the data folder. Spawned detached.
 */

type SpawnFn = (cmd: string, args: string[], opts: { detached: boolean; stdio: 'ignore' }) => { on(ev: 'error', fn: () => void): unknown; unref(): void };

const DARWIN_APPS = ['Microsoft Edge', 'Google Chrome', 'Brave Browser'];

/** The places to look, in order. Windows and macOS; none elsewhere. */
export function browserCandidates(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, home: string = homedir()): string[] {
  if (platform === 'darwin') {
    const bin = (base: string) => DARWIN_APPS.map((a) => posix.join(base, `${a}.app`, 'Contents', 'MacOS', a));
    return [...bin('/Applications'), ...bin(posix.join(home, 'Applications'))];
  }
  if (platform !== 'win32') return [];
  const pf = env.ProgramFiles ?? 'C:\\Program Files';
  const pf86 = env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  const local = env.LOCALAPPDATA;
  return [
    join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ...(local ? [join(local, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
  ];
}

export function pickBrowser(exists: (p: string) => boolean = existsSync, env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, home: string = homedir()): string | null {
  return browserCandidates(env, platform, home).find((p) => exists(p)) ?? null;
}

export function windowArgs(url: string, dataDir: string): string[] {
  return [`--app=${url}`, `--user-data-dir=${join(dataDir, 'browser')}`, '--no-first-run', '--no-default-browser-check'];
}

/** Opens the window. false when there is no browser to open it with (the caller then prints the URL). */
export function launchWindow(
  url: string,
  dataDir: string,
  deps: { platform?: string; home?: string; env?: NodeJS.ProcessEnv; exists?: (p: string) => boolean; spawn?: SpawnFn } = {},
): boolean {
  const platform = deps.platform ?? process.platform;
  const browser = pickBrowser(deps.exists ?? existsSync, deps.env ?? process.env, platform, deps.home ?? homedir());
  // macOS with no supported browser: the default browser opens the URL (a normal tab, not an app window).
  if (!browser && platform !== 'darwin') return false;
  const run: SpawnFn = deps.spawn ?? spawn;
  try {
    const child = browser
      ? run(browser, windowArgs(url, dataDir), { detached: true, stdio: 'ignore' })
      : run('/usr/bin/open', [url], { detached: true, stdio: 'ignore' });
    child.on('error', () => undefined);
    child.unref();
    return true;
  } catch {
    return false;
  }
}
