import { describe, expect, it, vi } from 'vitest';
import { browserCandidates, launchWindow, pickBrowser, windowArgs } from './launcher';

const ENV = { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' } as NodeJS.ProcessEnv;

describe('browser picker', () => {
  it('order: Edge x86, Edge x64, Chrome Program Files, Chrome x86, Chrome LOCALAPPDATA', () => {
    expect(browserCandidates(ENV, 'win32')).toEqual([
      'C:\\PF86\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\PF\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\PF\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\PF86\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Users\\u\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe',
    ]);
  });
  it('takes the first one that exists; Edge beats Chrome; none gives null', () => {
    const all = browserCandidates(ENV, 'win32');
    expect(pickBrowser(() => true, ENV, 'win32')).toBe(all[0]);
    expect(pickBrowser((p) => p === all[1] || p === all[2], ENV, 'win32')).toBe(all[1]);
    expect(pickBrowser((p) => p === all[4], ENV, 'win32')).toBe(all[4]);
    expect(pickBrowser(() => false, ENV, 'win32')).toBeNull();
  });
  it('no candidates off Windows', () => {
    expect(pickBrowser(() => true, ENV, 'linux')).toBeNull();
  });
  it('window flags', () => {
    expect(windowArgs('http://127.0.0.1:1/?token=t', 'C:\\data')).toEqual([
      '--app=http://127.0.0.1:1/?token=t',
      '--user-data-dir=C:\\data\\browser',
      '--no-first-run',
      '--no-default-browser-check',
    ]);
  });
});

/*
 * macOS (P3). ASSUMED SHAPE (the builder must match it):
 *   browserCandidates(env, platform, home = homedir()) and pickBrowser(exists, env, platform, home = homedir())
 *   launchWindow(url, dataDir, deps: { platform?, home?, env?, exists?, spawn? } = {}): boolean
 *     (replaces the old third `browser` parameter; index.ts only passes two arguments)
 *   darwin paths are built with path.posix.join, so they stay forward-slash even when these tests run on a Windows host.
 * Nothing here touches the real disk or starts a process: exists and spawn are fakes.
 */
const HOME = '/Users/tester';
const APPS = ['Microsoft Edge', 'Google Chrome', 'Brave Browser'];
const DARWIN_ORDER = [
  ...APPS.map((a) => `/Applications/${a}.app/Contents/MacOS/${a}`),
  ...APPS.map((a) => `${HOME}/Applications/${a}.app/Contents/MacOS/${a}`),
];
const fakeSpawn = () => vi.fn(() => ({ on: vi.fn(), unref: vi.fn() }));
const DATA = '/Users/tester/data';
const URL1 = 'http://127.0.0.1:1/?token=t';

describe('browser picker on macOS', () => {
  it('order: Edge, Chrome, Brave under /Applications, then the same three under <home>/Applications', () => {
    expect(browserCandidates({}, 'darwin', HOME)).toEqual(DARWIN_ORDER);
  });
  it('takes the first one that exists; /Applications beats ~/Applications; none gives null', () => {
    expect(pickBrowser(() => true, {}, 'darwin', HOME)).toBe(DARWIN_ORDER[0]);
    expect(pickBrowser((p) => p === DARWIN_ORDER[1] || p === DARWIN_ORDER[3], {}, 'darwin', HOME)).toBe(DARWIN_ORDER[1]);
    expect(pickBrowser((p) => p === DARWIN_ORDER[5], {}, 'darwin', HOME)).toBe(DARWIN_ORDER[5]);
    expect(pickBrowser(() => false, {}, 'darwin', HOME)).toBeNull();
  });
  it('the Windows list is not affected by a home argument', () => {
    expect(browserCandidates(ENV, 'win32', HOME)).toEqual(browserCandidates(ENV, 'win32'));
    expect(browserCandidates(ENV, 'win32', HOME).some((p) => p.includes('Applications'))).toBe(false);
  });
  it('linux still has no candidates', () => {
    expect(browserCandidates({}, 'linux', HOME)).toEqual([]);
  });
});

describe('launchWindow on macOS', () => {
  it('spawns the first browser found, detached, with the same window flags as Windows', () => {
    const spawn = fakeSpawn();
    const exists = (p: string) => p === DARWIN_ORDER[1] || p === DARWIN_ORDER[4];
    expect(launchWindow(URL1, DATA, { platform: 'darwin', home: HOME, env: {}, exists, spawn })).toBe(true);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledWith(DARWIN_ORDER[1], windowArgs(URL1, DATA), expect.objectContaining({ detached: true, stdio: 'ignore' }));
  });
  it('finds a browser under ~/Applications when /Applications has none', () => {
    const spawn = fakeSpawn();
    expect(launchWindow(URL1, DATA, { platform: 'darwin', home: HOME, env: {}, exists: (p) => p === DARWIN_ORDER[5], spawn })).toBe(true);
    expect(spawn.mock.calls[0][0]).toBe(DARWIN_ORDER[5]);
  });
  it('no browser found: spawns /usr/bin/open with just the url and still reports success (index.ts arms auto-exit on true)', () => {
    const spawn = fakeSpawn();
    expect(launchWindow(URL1, DATA, { platform: 'darwin', home: HOME, env: {}, exists: () => false, spawn })).toBe(true);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledWith('/usr/bin/open', [URL1], expect.objectContaining({ detached: true, stdio: 'ignore' }));
  });
  it('a found browser is never replaced by /usr/bin/open', () => {
    const spawn = fakeSpawn();
    launchWindow(URL1, DATA, { platform: 'darwin', home: HOME, env: {}, exists: () => true, spawn });
    expect(spawn.mock.calls.map((c) => c[0])).not.toContain('/usr/bin/open');
  });
});

describe('launchWindow off macOS is unchanged', () => {
  it('win32: spawns the first existing Windows browser with the window flags', () => {
    const spawn = fakeSpawn();
    const first = browserCandidates(ENV, 'win32')[1];
    expect(launchWindow(URL1, 'C:\\data', { platform: 'win32', home: 'C:\\Users\\u', env: ENV, exists: (p) => p === first, spawn })).toBe(true);
    expect(spawn).toHaveBeenCalledWith(first, windowArgs(URL1, 'C:\\data'), expect.objectContaining({ detached: true, stdio: 'ignore' }));
  });
  it('win32: no browser found returns false and spawns nothing (no /usr/bin/open)', () => {
    const spawn = fakeSpawn();
    expect(launchWindow(URL1, 'C:\\data', { platform: 'win32', home: 'C:\\Users\\u', env: ENV, exists: () => false, spawn })).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
  });
  it('linux: returns false and spawns nothing even when every path "exists"', () => {
    const spawn = fakeSpawn();
    expect(launchWindow(URL1, DATA, { platform: 'linux', home: HOME, env: {}, exists: () => true, spawn })).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
  });
});
