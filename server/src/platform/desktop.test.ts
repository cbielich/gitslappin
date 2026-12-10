import { win32 } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { isDesktop } from '../routes/open';
import { desktopPlatform } from './desktop';

/*
 * macOS Support, P1, Design 1 (spec "macOS Support.md"). Pure unit tests: platform, env, exists and lstat are all injected, so the darwin cases run on Windows.
 * Contract chosen by the test author (the builder must match it; the spec names only the factory and its four options):
 *   desktopPlatform({ platform, env, exists, lstat }) returns an object with
 *     terminal(root: string): Plan | null
 *     folder(root: string): Plan | null
 *     file(how: 'default' | 'show', abs: string): Plan | null
 *     runsAsProgram(abs: string): boolean          darwin: (lstat(abs).mode & 0o111) !== 0; win32: false, lstat is never called
 *   type Plan = { file: string; args: string[]; verbatim?: boolean }   verbatim = windowsVerbatimArguments (true only for win32 file default/show)
 *   null = "Not available on this server." (the program to start does not exist per the injected exists, or a bundle-shaped root for terminal).
 *   exists: (absPath: string) => boolean   lstat: (absPath: string) => { mode: number }
 * UNVERIFIED: whether the real module uses these method names and the null convention (the spec says only "returns spawn plans").
 */

const WIN_ROOT = 'C:\\repos\\proj';
const WIN_FILE = 'C:\\repos\\proj\\sub dir\\with space.txt';
const winExe = (sysRoot: string, ...rest: string[]): string => win32.join(sysRoot, ...rest);

const OPEN = '/usr/bin/open';
const TERMINAL = '/System/Applications/Utilities/Terminal.app';
const FINDER = '/System/Library/CoreServices/Finder.app';
const MAC_ROOT = '/Users/tester/repos/proj';
const MAC_FILE = '/Users/tester/repos/proj/sub dir/with space.txt';
const BUNDLE_EXT = ['.app', '.bundle', '.framework', '.plugin', '.kext', '.prefpane', '.appex', '.xpc', '.saver', '.qlgenerator', '.mdimporter', '.action', '.workflow', '.component'];

const norm = (p: string): string => p.replace(/\\/g, '/');
/** An exists() that is true for exactly the listed paths (compared with '\' read as '/') and records every path asked. */
function existsOnly(...paths: string[]) {
  const seen: string[] = [];
  const fn = (p: string): boolean => {
    seen.push(p);
    return paths.some((x) => norm(x) === norm(p));
  };
  return { fn, seen };
}
const noLstat = vi.fn((_p: string): { mode: number } => {
  throw new Error('lstat must not be called here');
});
const mac = (exists: (p: string) => boolean = existsOnly(TERMINAL, FINDER).fn, lstat: (p: string) => { mode: number } = noLstat) =>
  desktopPlatform({ platform: 'darwin', env: {}, exists, lstat });

describe('desktopPlatform win32: today\'s exact values (routes/open.ts:22-25, 53-56, 123-126)', () => {
  const env = { SystemRoot: 'D:\\WinTest' };
  const POWERSHELL = winExe('D:\\WinTest', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const EXPLORER = winExe('D:\\WinTest', 'explorer.exe');
  const win = (exists: (p: string) => boolean = () => true, e: NodeJS.ProcessEnv = env, lstat = noLstat) => desktopPlatform({ platform: 'win32', env: e, exists, lstat });

  it('terminal: absolute powershell.exe from SystemRoot, args exactly ["-NoExit"], not verbatim', () => {
    const p = win().terminal(WIN_ROOT);
    expect(p).not.toBeNull();
    expect(p!.file).toBe(POWERSHELL);
    expect(p!.args).toEqual(['-NoExit']);
    expect(p!.verbatim ?? false).toBe(false);
  });

  it('folder: absolute explorer.exe from SystemRoot, args exactly ["."], not verbatim', () => {
    const p = win().folder(WIN_ROOT);
    expect(p!.file).toBe(EXPLORER);
    expect(p!.args).toEqual(['.']);
    expect(p!.verbatim ?? false).toBe(false);
  });

  it('file default: explorer.exe with ONE argument "<abs>" (quotes included), verbatim true', () => {
    const p = win().file('default', WIN_FILE);
    expect(p!.file).toBe(EXPLORER);
    expect(p!.args).toEqual([`"${WIN_FILE}"`]);
    expect(p!.verbatim).toBe(true);
  });

  it('file show: explorer.exe with ONE argument /select,"<abs>", verbatim true', () => {
    const p = win().file('show', WIN_FILE);
    expect(p!.file).toBe(EXPLORER);
    expect(p!.args).toEqual([`/select,"${WIN_FILE}"`]);
    expect(p!.verbatim).toBe(true);
  });

  it('SystemRoot falls back to SYSTEMROOT, then to C:\\Windows', () => {
    expect(win(() => true, { SYSTEMROOT: 'E:\\W' }).folder(WIN_ROOT)!.file).toBe(winExe('E:\\W', 'explorer.exe'));
    expect(win(() => true, {}).folder(WIN_ROOT)!.file).toBe(winExe('C:\\Windows', 'explorer.exe'));
    expect(win(() => true, {}).terminal(WIN_ROOT)!.file).toBe(winExe('C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'));
  });

  it('a program that does not exist gives null for each plan, and exists was asked about that exact program', () => {
    const probe = existsOnly(); // nothing exists
    const p = win(probe.fn);
    expect(p.terminal(WIN_ROOT)).toBeNull();
    expect(p.folder(WIN_ROOT)).toBeNull();
    expect(p.file('default', WIN_FILE)).toBeNull();
    expect(p.file('show', WIN_FILE)).toBeNull();
    expect(probe.seen.map(norm)).toContain(norm(POWERSHELL));
    expect(probe.seen.map(norm)).toContain(norm(EXPLORER));
  });

  it('runsAsProgram is false on win32 and never calls lstat', () => {
    const lstat = vi.fn(() => ({ mode: 0o100755 }));
    expect(win(() => true, env, lstat).runsAsProgram('C:\\repos\\proj\\run.txt')).toBe(false);
    expect(lstat).not.toHaveBeenCalled();
  });

  it('a Windows root named like a bundle is not special on win32 (terminal and folder keep their plans)', () => {
    const p = win();
    expect(p.terminal('C:\\repos\\Foo.app')!.args).toEqual(['-NoExit']);
    expect(p.folder('C:\\repos\\Foo.app')!.args).toEqual(['.']);
  });
});

describe('desktopPlatform darwin: plans', () => {
  it('terminal: /usr/bin/open -a Terminal.app <root>, root as ONE unquoted argument', () => {
    for (const root of [MAC_ROOT, '/Users/te ster/my "proj"']) {
      const p = mac().terminal(root);
      expect(p).not.toBeNull();
      expect(p!.file).toBe(OPEN);
      expect(p!.args).toEqual(['-a', TERMINAL, root]);
      expect(p!.verbatim ?? false).toBe(false);
    }
  });

  it('folder: /usr/bin/open -a Finder.app <root>', () => {
    const p = mac().folder(MAC_ROOT);
    expect(p!.file).toBe(OPEN);
    expect(p!.args).toEqual(['-a', FINDER, MAC_ROOT]);
    expect(p!.verbatim ?? false).toBe(false);
  });

  it('file default: /usr/bin/open <abs> (one plain argument, no quotes)', () => {
    const p = mac().file('default', MAC_FILE);
    expect(p!.file).toBe(OPEN);
    expect(p!.args).toEqual([MAC_FILE]);
    expect(p!.verbatim ?? false).toBe(false);
  });

  it('file show: /usr/bin/open -R <abs>', () => {
    const p = mac().file('show', MAC_FILE);
    expect(p!.file).toBe(OPEN);
    expect(p!.args).toEqual(['-R', MAC_FILE]);
    expect(p!.verbatim ?? false).toBe(false);
  });

  it('nothing from env (SystemRoot etc.) leaks into a darwin plan', () => {
    const p = desktopPlatform({ platform: 'darwin', env: { SystemRoot: 'D:\\WinTest', HOME: '/Users/x' }, exists: (p) => !p.endsWith('/Contents/Info.plist'), lstat: noLstat });
    expect(p.terminal(MAC_ROOT)!.file).toBe(OPEN);
    expect(p.folder(MAC_ROOT)!.args).toEqual(['-a', FINDER, MAC_ROOT]);
  });

  it('Terminal.app missing: terminal is null (and exists was asked about Terminal.app); folder is unaffected', () => {
    const probe = existsOnly(FINDER);
    const p = mac(probe.fn);
    expect(p.terminal(MAC_ROOT)).toBeNull();
    expect(probe.seen).toContain(TERMINAL);
    expect(p.folder(MAC_ROOT)!.args).toEqual(['-a', FINDER, MAC_ROOT]);
  });

  it('Finder.app missing: folder is null (and exists was asked about Finder.app); terminal is unaffected', () => {
    const probe = existsOnly(TERMINAL);
    const p = mac(probe.fn);
    expect(p.folder(MAC_ROOT)).toBeNull();
    expect(probe.seen).toContain(FINDER);
    expect(p.terminal(MAC_ROOT)!.args).toEqual(['-a', TERMINAL, MAC_ROOT]);
  });
});

describe('desktopPlatform darwin: bundle-shaped root', () => {
  it.each(BUNDLE_EXT)('a root whose name ends %s: folder uses open -R <root>, terminal is null', (ext) => {
    for (const root of [`/Users/tester/Foo${ext}`, `/Users/tester/Foo${ext.toUpperCase()}`]) {
      const p = mac();
      expect(p.folder(root), root).toEqual(expect.objectContaining({ file: OPEN, args: ['-R', root] }));
      expect(p.terminal(root), root).toBeNull();
    }
  });

  it('<root>/Contents/Info.plist existing makes any root bundle-shaped (exists is asked about that exact path)', () => {
    const plist = `${MAC_ROOT}/Contents/Info.plist`;
    const probe = existsOnly(TERMINAL, FINDER, plist);
    const p = mac(probe.fn);
    expect(p.folder(MAC_ROOT)!.args).toEqual(['-R', MAC_ROOT]);
    expect(p.terminal(MAC_ROOT)).toBeNull();
    expect(probe.seen.map(norm)).toContain(plist);
  });

  it('not bundle-shaped: Contents/ without Info.plist, a name that only contains or lacks the extension, or a bundle higher up the path', () => {
    const exists = existsOnly(TERMINAL, FINDER, `${MAC_ROOT}/Contents`).fn;
    expect(mac(exists).folder(MAC_ROOT)!.args).toEqual(['-a', FINDER, MAC_ROOT]);
    for (const root of ['/Users/tester/my.app.backup', '/Users/tester/myapp', '/Users/tester/app', '/Users/tester/Foo.app/sub', '/Users/tester/frameworks']) {
      const p = mac();
      expect(p.folder(root)!.args, root).toEqual(['-a', FINDER, root]);
      expect(p.terminal(root)!.args, root).toEqual(['-a', TERMINAL, root]);
    }
  });

  it('a bundle-shaped root with Finder missing: folder is null', () => {
    expect(mac(existsOnly(TERMINAL).fn).folder('/Users/tester/Foo.app')).toBeNull();
  });
});

describe('desktopPlatform darwin: runsAsProgram (exec bit via the injected lstat)', () => {
  it.each([0o100755, 0o100700, 0o100010, 0o100001, 0o100111])('mode %o has an execute bit: true, and lstat was asked about that exact path', (mode) => {
    const lstat = vi.fn((_p: string) => ({ mode }));
    expect(mac(() => true, lstat).runsAsProgram(MAC_FILE)).toBe(true);
    expect(lstat).toHaveBeenCalledWith(MAC_FILE);
  });

  it.each([0o100644, 0o100600, 0o100444, 0o100000])('mode %o has no execute bit: false (lstat did run)', (mode) => {
    const lstat = vi.fn((_p: string) => ({ mode }));
    expect(mac(() => true, lstat).runsAsProgram(MAC_FILE)).toBe(false);
    expect(lstat).toHaveBeenCalledTimes(1);
  });
});

describe('isDesktop gate: (win32 or darwin) and bind 127.0.0.1 (routes/open.ts:28)', () => {
  it('darwin + 127.0.0.1 is a desktop; darwin + 0.0.0.0 and linux are not; win32 unchanged', () => {
    expect(isDesktop('127.0.0.1', 'darwin')).toBe(true);
    expect(isDesktop('0.0.0.0', 'darwin')).toBe(false);
    expect(isDesktop('127.0.0.1', 'linux')).toBe(false);
    expect(isDesktop('127.0.0.1', 'freebsd')).toBe(false);
    expect(isDesktop('127.0.0.1', 'win32')).toBe(true);
    expect(isDesktop('0.0.0.0', 'win32')).toBe(false);
  });
});
