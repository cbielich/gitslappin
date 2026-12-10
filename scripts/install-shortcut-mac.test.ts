import { execFileSync } from 'node:child_process';
import * as realFs from 'node:fs';
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

/*
 * Phase P4: macOS .app installer. Expected in scripts/install-shortcut-mac.mjs (importing must NOT run the CLI):
 *   buildMacPlan({ repo, node, appsDir }) -> {
 *     repo, node, appsDir,
 *     appPath: <appsDir>/GitSlappin.app,
 *     files: [ { path, mode, content }, ... ]   // in WRITE ORDER: Contents/MacOS/GitSlappin (mode 0o755, content = sh text),
 *                                               // Contents/Resources/gitslappin.icns (content = Buffer), Contents/Info.plist (content = XML text, LAST)
 *   }                                           // content may be string or Buffer/Uint8Array. Throws (never returns) on a refused character.
 *   writeMacApp(plan, { fs?, readPlist }) -> sync or Promise; fs defaults to node:fs (sync API); readPlist(infoPlistPath) -> object | Promise<object>,
 *                                               // throws when the plist cannot be parsed. Throws an Error whose message matches /refus/i and writes NOTHING.
 *   main(argv) -> exit code (0 ok); flags --dry-run, --repo <p>, --apps-dir <p>; with --dry-run prints JSON { dryRun: true, ...plan } and writes/creates nothing.
 * Also in scripts/install-shortcut.mjs: export `main(argv, platform = process.platform)` (sync or async, returns exit code); on 'darwin' it
 *   delegates to the mac module's main, otherwise behaves exactly as today. The existing install-shortcut.test.ts must keep passing.
 * The icns is built from assets/gitslappin.ico in THIS repo (next to scripts/), not from the --repo folder. Pure node: no sips / iconutil.
 * Every file written by these tests lives under a mkdtemp folder named gitslappin-test-*. Nothing is deleted (the OS cleans the temp folder).
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const MAC = join(HERE, 'install-shortcut-mac.mjs');
const WIN = join(HERE, 'install-shortcut.mjs');
const ICO = join(HERE, '..', 'assets', 'gitslappin.ico');

interface PlanFile {
  path: string;
  mode?: number;
  content: string | Uint8Array;
}
interface MacPlan {
  repo: string;
  node: string;
  appsDir: string;
  appPath: string;
  files: PlanFile[];
}
type FsLike = typeof realFs;
interface MacModule {
  buildMacPlan: (a: { repo: string; node: string; appsDir: string }) => MacPlan;
  writeMacApp: (plan: MacPlan, deps: { fs?: FsLike; readPlist: (p: string) => unknown }) => unknown;
  stableNodePath: (execPath: string, exists: (p: string) => boolean) => string;
}

const norm = (p: string) => p.replace(/\\/g, '/');
const loadMac = async () => (await import(pathToFileURL(MAC).href)) as MacModule;
const text = (c: string | Uint8Array) => (typeof c === 'string' ? c : Buffer.from(c).toString('utf8'));
const bytes = (c: string | Uint8Array) => Buffer.from(c as string | Uint8Array);
const tmp = () => mkdtempSync(join(tmpdir(), 'gitslappin-test-mac-'));
const NODE = '/opt/homebrew/bin/node';
const SAFE_REPO = '/Users/gitslappin-test/Code/gitslappin';
const PATH_TAIL = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';

const fileOf = (plan: MacPlan, suffix: string) => {
  const f = plan.files.find((x) => norm(x.path).endsWith(suffix));
  if (!f) throw new Error(`plan has no file ending ${suffix}`);
  return f;
};
const EXE = 'Contents/MacOS/GitSlappin';
const ICNS = 'Contents/Resources/gitslappin.icns';
const PLIST = 'Contents/Info.plist';

async function plan(over: Partial<{ repo: string; node: string; appsDir: string }> = {}) {
  const { buildMacPlan } = await loadMac();
  return buildMacPlan({ repo: SAFE_REPO, node: NODE, appsDir: '/Users/gitslappin-test/Applications', ...over });
}
const launcherOf = (p: MacPlan) => text(fileOf(p, EXE).content);
const plistOf = (p: MacPlan) => text(fileOf(p, PLIST).content);

/* ---------- plan ---------- */

describe('buildMacPlan: layout', () => {
  it('puts the app at <appsDir>/GitSlappin.app and lists the three files, Info.plist last', async () => {
    const appsDir = join(tmp(), 'Applications');
    const p = await plan({ appsDir });
    expect(norm(p.appPath)).toBe(norm(join(appsDir, 'GitSlappin.app')));
    expect(p.files.map((f) => norm(f.path))).toEqual(
      [EXE, ICNS, PLIST].map((rel) => norm(join(appsDir, 'GitSlappin.app', rel))),
    );
    expect(p.repo).toBe(SAFE_REPO);
  });

  it('marks the launcher executable (0o755)', async () => {
    expect((fileOf(await plan(), EXE)).mode).toBe(0o755);
  });

  it('references neither the real ~/Applications nor ~/Library/Logs in any plan path (the script text only has the literal "$HOME")', async () => {
    const appsDir = join(tmp(), 'Applications');
    const p = await plan({ appsDir });
    const home = norm(homedir());
    for (const path of [p.appPath, ...p.files.map((f) => f.path)]) {
      expect(norm(path).startsWith(norm(appsDir))).toBe(true);
      expect(norm(path).startsWith(`${home}/Applications`)).toBe(false);
      expect(norm(path)).not.toContain(`${home}/Library/Logs`);
    }
    expect(launcherOf(p)).not.toContain(homedir());
  });
});

/* ---------- launcher text ---------- */

describe('buildMacPlan: launcher script', () => {
  it('has the exact shape: shebang, cd, PATH, log dir, detached nohup node start.mjs, exit 0', async () => {
    const text = launcherOf(await plan());
    const lines = text.split('\n');
    expect(lines[0]).toBe('#!/bin/sh');
    expect(text).toContain(`cd '${SAFE_REPO}'`);
    expect(text).toContain(`PATH='/opt/homebrew/bin':${PATH_TAIL}`);
    expect(text).toContain('mkdir -p "$HOME/Library/Logs"');
    expect(text).toContain(`nohup '${NODE}' scripts/start.mjs >> "$HOME/Library/Logs/GitSlappin.log" 2>&1 &`);
    expect(lines.filter((l) => l.trim() !== '').pop()).toBe('exit 0');
    const at = (s: string) => text.indexOf(s);
    expect(at(`cd '${SAFE_REPO}'`)).toBeLessThan(at('nohup'));
    expect(at('PATH=')).toBeLessThan(at('nohup'));
    expect(at('mkdir -p')).toBeLessThan(at('nohup'));
  });

  it('hands itself to launchd first (own label per launch), serves in the foreground there and removes its own job; nohup is only the fallback', async () => {
    const text = launcherOf(await plan());
    const lines = text.split('\n');
    expect(lines).toContain('case "$0" in /*) self=$0 ;; *) self=$PWD/$0 ;; esac');
    expect(lines).toContain('job="local.gitslappin.$$"');
    expect(lines).toContain('/bin/launchctl submit -l "$job" -- "$self" --serve "$job" && exit 0');
    expect(lines).toContain(`  '${NODE}' scripts/start.mjs >> "$HOME/Library/Logs/GitSlappin.log" 2>&1`); // foreground: no nohup, no &
    expect(lines).toContain('  /bin/launchctl remove "$2"');
    const at = (s: string) => text.indexOf(s);
    expect(at('self=$0')).toBeLessThan(at(`cd '${SAFE_REPO}'`)); // $0 is resolved before the folder changes
    expect(at('if [ "$1" = --serve ]')).toBeLessThan(at('launchctl submit'));
    expect(at('launchctl submit')).toBeLessThan(at('nohup'));
    expect(at('mkdir -p')).toBeLessThan(at('if [ "$1" = --serve ]'));
  });

  it('puts the directory of the node binary first on PATH', async () => {
    const node = '/Users/gitslappin-test/.nvm/versions/node/v22.1.0/bin/node';
    const text = launcherOf(await plan({ node }));
    expect(text).toContain(`PATH='/Users/gitslappin-test/.nvm/versions/node/v22.1.0/bin':${PATH_TAIL}`);
    expect(text).toContain(`nohup '${node}' scripts/start.mjs`);
  });

  it("turns every single quote in the repo and node paths into '\\'' and never leaves the raw path in the script", async () => {
    const repo = `/Users/o'brien/it's $HOME; "q" \`id\` & calc`;
    const node = `/Users/o'brien/node's/bin/node`;
    const text = launcherOf(await plan({ repo, node }));
    const esc = (s: string) => s.replace(/'/g, `'\\''`);
    expect(text).toContain(`cd '${esc(repo)}'`);
    expect(text).toContain(`PATH='${esc("/Users/o'brien/node's/bin")}':${PATH_TAIL}`);
    expect(text).toContain(`nohup '${esc(node)}' scripts/start.mjs`);
    expect(text.split(repo).length).toBe(1);
    expect(text.split(node).length).toBe(1);
  });

  it.each([
    ['repo', '\0'],
    ['repo', '\r'],
    ['repo', '\n'],
    ['node', '\0'],
    ['node', '\r'],
    ['node', '\n'],
  ] as const)('refuses %s containing %j', async (which, ch) => {
    const bad = which === 'repo' ? { repo: `${SAFE_REPO}${ch}x` } : { node: `${NODE}${ch}x` };
    await expect(plan(bad)).rejects.toThrow();
  });

  it.each(['../gitslappin', 'repo', './repo', '-weird', '-rf /'])('refuses a repo that is not an absolute path: %j', async (repo) => {
    await expect(plan({ repo })).rejects.toThrow();
  });

  it.each(['/opt/home:brew/bin/node', '/Users/gitslappin-test/a:b/c/node'])('refuses a node path whose folder contains ":" (it would split PATH): %j', async (node) => {
    await expect(plan({ node })).rejects.toThrow();
  });

  it('contains no single ">" redirect (only ">>" and "2>&1") and no rm, mv or kill', async () => {
    const text = launcherOf(await plan());
    expect(text).toContain('>>'); // the code path ran and produced a redirect to inspect
    expect(text.replace(/>>/g, '').replace(/2>&1/g, '')).not.toContain('>');
    expect(text).not.toMatch(/\b(rm|mv|kill|killall|pkill)\b/);
  });
});

/* ---------- Info.plist ---------- */

describe('buildMacPlan: Info.plist', () => {
  const unescapeXml = (s: string) =>
    s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_m, e: string) =>
      e === 'amp' ? '&' : e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'"
        : String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
  const valueOf = (xml: string, key: string) => {
    const m = xml.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`));
    return m ? unescapeXml(m[1]) : undefined;
  };

  it('is an XML plist with the constant keys and the repo in GitSlappinRepo', async () => {
    const xml = plistOf(await plan());
    expect(xml.startsWith('<?xml')).toBe(true);
    expect(xml).toContain('<plist version="1.0">');
    expect(valueOf(xml, 'CFBundleExecutable')).toBe('GitSlappin');
    expect(valueOf(xml, 'CFBundleIdentifier')).toBe('local.gitslappin');
    expect(valueOf(xml, 'CFBundlePackageType')).toBe('APPL');
    expect(valueOf(xml, 'CFBundleIconFile')).toBe('gitslappin');
    expect(valueOf(xml, 'CFBundleName')?.length).toBeGreaterThan(0);
    expect(valueOf(xml, 'GitSlappinRepo')).toBe(SAFE_REPO);
  });

  it('XML-escapes & < > " \' in the repo path (round-trips to the exact repo, raw characters never appear)', async () => {
    const repo = `/Users/x/a&b<c>d"e'f`;
    const xml = plistOf(await plan({ repo }));
    expect(valueOf(xml, 'GitSlappinRepo')).toBe(repo);
    expect(xml).not.toContain('a&b');
    expect(xml).not.toContain('b<c>');
    expect(xml).toContain('a&amp;b&lt;c&gt;d');
    expect(xml.split(repo).length).toBe(1);
  });

  it.each(['\x01', '\x08', '\x0B', '\x0C', '\x1B', '\x1F', '￾'])('refuses an XML-illegal character %j in the repo path', async (ch) => {
    await expect(plan({ repo: `${SAFE_REPO}${ch}x` })).rejects.toThrow();
  });
});

/* ---------- icns ---------- */

describe('buildMacPlan: gitslappin.icns', () => {
  const icoImages = () => {
    const ico = readFileSync(ICO);
    const count = ico.readUInt16LE(4);
    const bySize = new Map<number, Buffer>();
    for (let i = 0; i < count; i++) {
      const e = 6 + 16 * i;
      const size = ico[e] === 0 ? 256 : ico[e];
      bySize.set(size, ico.subarray(ico.readUInt32LE(e + 12), ico.readUInt32LE(e + 12) + ico.readUInt32LE(e + 8)));
    }
    return bySize;
  };
  const SIZE_OF: Record<string, number> = { icp4: 16, icp5: 32, ic08: 256 };
  const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  it("starts with 'icns' and the big-endian total length, then tiles into entries with valid 8-byte headers", async () => {
    const buf = bytes(fileOf(await plan(), ICNS).content);
    expect(buf.subarray(0, 4).toString('latin1')).toBe('icns');
    expect(buf.readUInt32BE(4)).toBe(buf.length);
    let off = 8;
    let n = 0;
    while (off < buf.length) {
      expect(off + 8).toBeLessThanOrEqual(buf.length);
      const len = buf.readUInt32BE(off + 4);
      expect(len).toBeGreaterThan(8);
      expect(off + len).toBeLessThanOrEqual(buf.length);
      expect(buf.subarray(off, off + 4).toString('latin1')).toMatch(/^[ -~]{4}$/);
      off += len;
      n++;
    }
    expect(off).toBe(buf.length); // entries tile the file exactly
    expect(n).toBeGreaterThan(0);
  });

  it('holds icp4, icp5 and ic08 entries whose payloads are byte-for-byte the matching PNG images of assets/gitslappin.ico', async () => {
    const buf = bytes(fileOf(await plan(), ICNS).content);
    const images = icoImages();
    const seen: string[] = [];
    for (let off = 8; off < buf.length; ) {
      const type = buf.subarray(off, off + 4).toString('latin1');
      const len = buf.readUInt32BE(off + 4);
      const payload = buf.subarray(off + 8, off + len);
      expect(Object.keys(SIZE_OF), `unexpected entry type ${type}`).toContain(type);
      expect(payload.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
      expect(payload.equals(images.get(SIZE_OF[type]) as Buffer), `${type} payload`).toBe(true);
      seen.push(type);
      off += len;
    }
    expect(seen.sort()).toEqual(['ic08', 'icp4', 'icp5']);
  });

  it('is built in pure node (the module does not call sips or iconutil) and is the same bytes every time', async () => {
    expect(readFileSync(MAC, 'utf8')).not.toMatch(/iconutil|\bsips\b/);
    expect(bytes(fileOf(await plan(), ICNS).content).equals(bytes(fileOf(await plan(), ICNS).content))).toBe(true);
  });
});

/* ---------- writeMacApp ---------- */

// Symlink capability probe (Windows needs privilege or developer mode). Cases that need symlinks are skipped, not failed, when it cannot link.
const CAN_SYMLINK = (() => {
  try {
    const d = tmp();
    writeFileSync(join(d, 'a'), 'x');
    symlinkSync(join(d, 'a'), join(d, 'b'), 'file');
    return lstatSync(join(d, 'b')).isSymbolicLink();
  } catch {
    return false;
  }
})();

// Hard-link capability probe (same idea: skip, don't fail, where linkSync is not allowed).
const CAN_HARDLINK = (() => {
  try {
    const d = tmp();
    writeFileSync(join(d, 'a'), 'x');
    linkSync(join(d, 'a'), join(d, 'b'));
    return lstatSync(join(d, 'a')).nlink > 1;
  } catch {
    return false;
  }
})();

type Part = 'app' | 'Contents' | 'MacOS' | 'Resources' | 'Info.plist' | 'executable' | 'icns';
const PARTS: Part[] = ['app', 'Contents', 'MacOS', 'Resources', 'Info.plist', 'executable', 'icns'];

/** A previous install made by hand. `link` turns one part into a symlink to a real copy kept in `store`; `omitPlist` leaves Info.plist out. */
function buildExisting(appsDir: string, store: string, opts: { link?: Part; omitPlist?: boolean } = {}) {
  mkdirSync(appsDir, { recursive: true });
  mkdirSync(store, { recursive: true });
  const put = (path: string, part: Part, kind: 'dir' | 'file', fill?: (real: string) => void) => {
    const real = part === opts.link ? join(store, `real-${part}`) : path;
    if (kind === 'dir') {
      mkdirSync(real, { recursive: true });
      fill?.(real);
    } else {
      writeFileSync(real, `old ${part}`);
    }
    if (part === opts.link) symlinkSync(real, path, kind);
  };
  const app = join(appsDir, 'GitSlappin.app');
  put(app, 'app', 'dir', (a) => {
    put(join(a, 'Contents'), 'Contents', 'dir', (c) => {
      put(join(c, 'MacOS'), 'MacOS', 'dir', (m) => put(join(m, 'GitSlappin'), 'executable', 'file'));
      put(join(c, 'Resources'), 'Resources', 'dir', (r) => put(join(r, 'gitslappin.icns'), 'icns', 'file'));
      if (!opts.omitPlist) put(join(c, 'Info.plist'), 'Info.plist', 'file');
    });
  });
  return app;
}

/** Everything under the given folders: path, kind, content or link target. Used to prove "nothing was written". */
function snapshot(...roots: string[]): string[] {
  const out: string[] = [];
  const walk = (p: string) => {
    if (!existsSync(p) && !lstatSync(p, { throwIfNoEntry: false })) return;
    const st = lstatSync(p);
    if (st.isSymbolicLink()) out.push(`L ${p} -> ${readlinkSync(p)}`);
    else if (st.isDirectory()) {
      out.push(`D ${p}`);
      for (const n of readdirSync(p).sort()) walk(join(p, n));
    } else out.push(`F ${p} ${st.size} ${readFileSync(p).toString('base64')}`);
  };
  for (const r of roots) walk(r);
  return out;
}

const MUTATING = /^(write|append|mkdir|copy|cp|rename|chmod|symlink|link|truncate|rm|unlink|rmdir|utimes|chown)/i;
/** node:fs wrapped so every call is recorded (any method name; realpathSync.native etc. keep working). */
function spyFs() {
  const calls: { name: string; paths: string[] }[] = [];
  const fs = new Proxy(realFs, {
    get(target, key: string) {
      const v = (target as unknown as Record<string, unknown>)[key];
      if (typeof v !== 'function') return v;
      const wrapped = (...a: unknown[]) => {
        calls.push({ name: key, paths: a.filter((x): x is string => typeof x === 'string') });
        return (v as (...x: unknown[]) => unknown).apply(target, a);
      };
      return Object.assign(wrapped, v);
    },
  }) as FsLike;
  const isWrite = (c: { name: string; paths: string[] }) =>
    MUTATING.test(c.name) || (/^open/i.test(c.name) && c.paths.some((s) => /^[wa]x?\+?$/.test(s)));
  return { fs, calls, writes: () => calls.map((c, i) => ({ ...c, i })).filter(isWrite) };
}

async function attempt(fn: () => unknown): Promise<Error | null> {
  try {
    await fn();
    return null;
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}

function setup() {
  const root = tmp();
  const repo = join(root, 'repo');
  mkdirSync(repo);
  return { root, repo, appsDir: join(root, 'Applications'), store: join(root, 'store') };
}

describe('writeMacApp: fresh install and replace', () => {
  it('fresh install creates the executable, icns and Info.plist with the planned content (no real home folder touched)', async () => {
    const { repo, appsDir } = setup();
    mkdirSync(appsDir);
    const { writeMacApp } = await loadMac();
    const p = await plan({ repo, appsDir });
    const spy = spyFs();
    const readPlist = vi.fn(() => ({ GitSlappinRepo: repo }));
    await writeMacApp(p, { fs: spy.fs, readPlist });
    for (const f of p.files) {
      expect(existsSync(f.path), f.path).toBe(true);
      expect(readFileSync(f.path).equals(bytes(f.content)), f.path).toBe(true);
    }
    const home = norm(homedir());
    for (const w of spy.writes()) {
      for (const s of w.paths.filter((x) => /[\\/]/.test(x))) {
        expect(norm(s).startsWith(norm(appsDir)), `${w.name} ${s}`).toBe(true);
        expect(norm(s)).not.toContain(`${home}/Library/Logs`);
      }
    }
    expect(spy.writes().length).toBeGreaterThan(0); // the code path ran through the injected fs
    expect(readPlist).not.toHaveBeenCalled(); // nothing existed to read
  });

  it('creates a missing apps folder (the first install on a Mac with no ~/Applications)', async () => {
    const { repo, appsDir } = setup();
    expect(existsSync(appsDir)).toBe(false);
    const { writeMacApp } = await loadMac();
    const p = await plan({ repo, appsDir });
    await writeMacApp(p, { readPlist: () => ({ GitSlappinRepo: repo }) });
    expect(existsSync(fileOf(p, PLIST).path)).toBe(true);
  });

  it('writes the executable, then the icns, then Info.plist last, and never deletes anything', async () => {
    const { repo, appsDir } = setup();
    mkdirSync(appsDir);
    const { writeMacApp } = await loadMac();
    const p = await plan({ repo, appsDir });
    const spy = spyFs();
    await writeMacApp(p, { fs: spy.fs, readPlist: () => ({ GitSlappinRepo: repo }) });
    const w = spy.writes();
    const touching = (suffix: string) => {
      const target = norm(fileOf(p, suffix).path);
      return w.filter((c) => c.paths.some((s) => norm(s).startsWith(target))).map((c) => c.i);
    };
    const [exe, icns, plist] = [touching(EXE), touching(ICNS), touching(PLIST)];
    expect(exe.length && icns.length && plist.length).toBeTruthy();
    expect(Math.min(...exe)).toBeLessThan(Math.min(...icns));
    expect(Math.max(...exe)).toBeLessThan(Math.min(...plist));
    expect(Math.max(...icns)).toBeLessThan(Math.min(...plist));
    expect(spy.calls.filter((c) => /^(rm|unlink|rmdir)/i.test(c.name))).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('leaves the launcher mode 0o755 on disk', async () => {
    const { repo, appsDir } = setup();
    mkdirSync(appsDir);
    const { writeMacApp } = await loadMac();
    const p = await plan({ repo, appsDir });
    await writeMacApp(p, { readPlist: () => ({ GitSlappinRepo: repo }) });
    expect(statSync(fileOf(p, EXE).path).mode & 0o777).toBe(0o755);
  });

  it('replaces an existing install of the same repo (plist read through readPlist, old content overwritten)', async () => {
    const { repo, appsDir, store } = setup();
    const app = buildExisting(appsDir, store);
    const { writeMacApp } = await loadMac();
    const p = await plan({ repo, appsDir });
    const readPlist = vi.fn(() => ({ GitSlappinRepo: repo }));
    await writeMacApp(p, { readPlist });
    expect(readPlist).toHaveBeenCalledTimes(1);
    expect(norm(String(readPlist.mock.calls[0][0]))).toBe(norm(join(app, 'Contents', 'Info.plist')));
    for (const f of p.files) expect(readFileSync(f.path).equals(bytes(f.content)), f.path).toBe(true);
  });
});

describe('writeMacApp: refusals write nothing', () => {
  async function expectRefusal(prep: (s: ReturnType<typeof setup>) => void, readPlist: (repo: string) => (p: string) => unknown, message?: RegExp) {
    const s = setup();
    prep(s);
    const { writeMacApp } = await loadMac();
    const p = await plan({ repo: s.repo, appsDir: s.appsDir });
    const before = snapshot(s.appsDir, s.store);
    const spy = spyFs();
    const err = await attempt(() => writeMacApp(p, { fs: spy.fs, readPlist: readPlist(s.repo) }));
    expect(err, 'writeMacApp should have thrown').not.toBeNull();
    expect(err?.message).toMatch(/refus/i);
    if (message) expect(err?.message).toMatch(message);
    expect(snapshot(s.appsDir, s.store)).toEqual(before);
    expect(spy.writes()).toEqual([]);
    expect(spy.calls.length).toBeGreaterThan(0); // it did look at the disk before refusing
  }
  const good = (repo: string) => () => ({ GitSlappinRepo: repo });

  it('existing GitSlappin.app that is an empty folder (no Info.plist)', async () => {
    await expectRefusal((s) => mkdirSync(join(s.appsDir, 'GitSlappin.app'), { recursive: true }), good);
  });

  it('existing app with Contents but no Info.plist (even if readPlist would say it is ours)', async () => {
    await expectRefusal((s) => buildExisting(s.appsDir, s.store, { omitPlist: true }), good);
  });

  it('plist that readPlist cannot parse (throws)', async () => {
    await expectRefusal((s) => buildExisting(s.appsDir, s.store), () => () => {
      throw new Error('plutil: unparseable');
    });
  });

  it.each([
    ['no GitSlappinRepo key', {}],
    ['empty GitSlappinRepo', { GitSlappinRepo: '' }],
    ['non-string GitSlappinRepo', { GitSlappinRepo: 42 }],
    ['someone else\'s app (other keys only)', { CFBundleIdentifier: 'local.gitslappin' }],
  ])('plist with %s', async (_name, plist) => {
    await expectRefusal((s) => buildExisting(s.appsDir, s.store), () => () => plist);
  });

  it('the message for an empty GitSlappin.app says a half-written app can be deleted and the installer re-run', async () => {
    await expectRefusal((s) => mkdirSync(join(s.appsDir, 'GitSlappin.app'), { recursive: true }), good, /delete/i);
  });

  it('the message for an app with no Contents/Info.plist says it can be deleted and the installer re-run', async () => {
    await expectRefusal((s) => buildExisting(s.appsDir, s.store, { omitPlist: true }), good, /delete/i);
  });

  describe.each([
    ['executable', ['Contents', 'MacOS', 'GitSlappin']],
    ['icns', ['Contents', 'Resources', 'gitslappin.icns']],
  ])('hard link on the existing %s', (_name, rel) => {
    it.skipIf(!CAN_HARDLINK)('is refused (nlink > 1) even when the plist says the app is ours', async () => {
      await expectRefusal(
        (s) => {
          const app = buildExisting(s.appsDir, s.store);
          linkSync(join(app, ...rel), join(s.store, 'hardlink-copy'));
          expect(lstatSync(join(app, ...rel)).nlink).toBeGreaterThan(1);
        },
        good,
      );
    });
  });

  it('GitSlappinRepo is a different repo (a sibling folder with a longer name, compared exactly)', async () => {
    await expectRefusal(
      (s) => {
        mkdirSync(`${s.repo}-copy`);
        buildExisting(s.appsDir, s.store);
      },
      (repo) => () => ({ GitSlappinRepo: `${repo}-copy` }),
    );
  });

  it('GitSlappinRepo is a different repo (a folder that does not exist)', async () => {
    await expectRefusal((s) => buildExisting(s.appsDir, s.store), (repo) => () => ({ GitSlappinRepo: join(repo, '..', 'gitslappin-test-other') }));
  });

  describe.each(PARTS)('symlink at %s', (part) => {
    it.skipIf(!CAN_SYMLINK)('is refused even when the plist says the app is ours', async () => {
      await expectRefusal((s) => buildExisting(s.appsDir, s.store, { link: part }), good);
    });
  });
});

/* ---------- CLI and dispatch ---------- */

describe('install-shortcut-mac CLI', () => {
  it('--dry-run --repo --apps-dir prints a JSON plan and creates nothing (not even the apps folder)', () => {
    const root = tmp();
    const repo = join(root, 'repo');
    const appsDir = join(root, 'Applications-not-created');
    mkdirSync(repo);
    const run = () =>
      JSON.parse(execFileSync('node', [MAC, '--dry-run', '--repo', repo, '--apps-dir', appsDir], { encoding: 'utf8', timeout: 30_000 })) as MacPlan & { dryRun: boolean };
    const before = snapshot(root);
    const out = run();
    expect(out.dryRun).toBe(true);
    expect(out.repo).toBe(repo);
    expect(norm(out.appPath)).toBe(norm(join(appsDir, 'GitSlappin.app')));
    expect(out.files.map((f) => norm(f.path))).toEqual([EXE, ICNS, PLIST].map((r) => norm(join(appsDir, 'GitSlappin.app', r))));
    expect(run().files.map((f) => f.path)).toEqual(out.files.map((f) => f.path)); // ran twice, same plan
    expect(existsSync(appsDir)).toBe(false);
    expect(snapshot(root)).toEqual(before);
  });
});

describe('install-shortcut-mac CLI: relative --repo', () => {
  it('is resolved against the current folder before planning (the dry-run JSON shows an absolute repo)', () => {
    const root = tmp();
    mkdirSync(join(root, 'repo'));
    const out = JSON.parse(
      execFileSync('node', [MAC, '--dry-run', '--repo', 'repo', '--apps-dir', join(root, 'Applications-not-created')], { encoding: 'utf8', cwd: root, timeout: 30_000 }),
    ) as MacPlan;
    expect(norm(out.repo)).toBe(norm(resolve(root, 'repo')));
    expect(norm(out.repo).startsWith('/') || /^[A-Za-z]:\//.test(norm(out.repo))).toBe(true);
    expect(text(fileOf(out, EXE).content)).toContain(`cd '${out.repo}'`);
  });
});

describe('stableNodePath (Homebrew Cellar path -> stable symlink)', () => {
  it.each([
    ['/opt/homebrew/Cellar/node/22.1.0/bin/node', '/opt/homebrew/bin/node'],
    ['/usr/local/Cellar/node/23.0.0/bin/node', '/usr/local/bin/node'],
    ['/opt/homebrew/Cellar/node@22/22.5.1/bin/node', '/opt/homebrew/opt/node@22/bin/node'],
    ['/usr/local/Cellar/node@20/20.11.0/bin/node', '/usr/local/opt/node@20/bin/node'],
  ])('%s -> %s when the stable path exists', async (execPath, stable) => {
    const { stableNodePath } = await loadMac();
    const exists = vi.fn((p: string) => p === stable);
    expect(stableNodePath(execPath, exists)).toBe(stable);
    expect(exists).toHaveBeenCalledWith(stable);
  });

  it('returns the Cellar path unchanged when the stable path is missing (and did check for it)', async () => {
    const { stableNodePath } = await loadMac();
    const exists = vi.fn(() => false);
    const cellar = '/opt/homebrew/Cellar/node@22/22.5.1/bin/node';
    expect(stableNodePath(cellar, exists)).toBe(cellar);
    expect(exists).toHaveBeenCalledWith('/opt/homebrew/opt/node@22/bin/node');
  });

  it.each([
    '/Users/gitslappin-test/.nvm/versions/node/v22.1.0/bin/node',
    '/opt/homebrew/bin/node',
    '/opt/homebrew/Cellar/node/22.1.0/libexec/bin/node',
    '/opt/other/Cellar/node/22.1.0/bin/node',
  ])('returns a non-Cellar path unchanged: %s', async (execPath) => {
    const { stableNodePath } = await loadMac();
    expect(stableNodePath(execPath, () => true)).toBe(execPath);
  });
});

describe('install-shortcut.mjs dispatch', () => {
  afterEach(() => vi.restoreAllMocks());

  it("main(argv, 'darwin') runs the mac installer (a mac plan, no .lnk shortcuts, no PowerShell) and writes nothing", async () => {
    const root = tmp();
    const repo = join(root, 'repo');
    const appsDir = join(root, 'Applications-not-created');
    mkdirSync(repo);
    const mod = (await import(pathToFileURL(WIN).href)) as { main: (argv: string[], platform?: string) => unknown };
    expect(typeof mod.main).toBe('function');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const code = await mod.main(['--dry-run', '--repo', repo, '--apps-dir', appsDir], 'darwin');
    expect(code).toBe(0);
    const out = JSON.parse(log.mock.calls.map((c) => c.join(' ')).join('\n')) as Partial<MacPlan> & { dryRun: boolean; shortcuts?: unknown };
    expect(out.dryRun).toBe(true);
    expect(norm(String(out.appPath))).toBe(norm(join(appsDir, 'GitSlappin.app')));
    expect(out.shortcuts).toBeUndefined();
    expect(existsSync(appsDir)).toBe(false);
  });
});
