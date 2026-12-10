// Creates GitSlappin.app in ~/Applications (Launchpad / Spotlight / Dock). macOS only.
//   node scripts/install-shortcut-mac.mjs --dry-run [--repo <path>] [--apps-dir <path>]   prints the plan as JSON, writes nothing
//   node scripts/install-shortcut-mac.mjs [--repo <path>] [--apps-dir <path>]             writes the app
// An existing GitSlappin.app is replaced only when its Info.plist names this repo (GitSlappinRepo); otherwise the script
// refuses and writes nothing. Symlinks anywhere in the app are refused. Nothing is ever deleted; the log file is never touched.
import { spawnSync } from 'node:child_process';
import * as nodeFs from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, posix, resolve, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ICO_PATH = join(HERE, '..', 'assets', 'gitslappin.ico');
const PLUTIL = '/usr/bin/plutil';
const APP_NAME = 'GitSlappin.app';
const PATH_TAIL = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
// icns entry type for each PNG size taken from the .ico
const ICNS_TYPES = [
  ['icp4', 16],
  ['icp5', 32],
  ['ic08', 256],
];
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Characters XML 1.0 cannot carry (control chars except tab/LF/CR, U+FFFE/U+FFFF, lone surrogates).
const XML_ILLEGAL = /[\0-\x08\x0B\x0C\x0E-\x1F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const shQuote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
const xmlEscape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/*
 * The server must not run as a child of this unsigned app: macOS then adds about 25 ms to every program the server
 * starts (measured: 26 ms against 1.5 ms for a no-op), and the server starts several git processes per action.
 * So the launcher hands itself to launchd (`launchctl submit ... --serve`), which runs the server at full speed.
 * launchd keeps a submitted job, so the --serve run removes its own job when the server exits. Each launch uses its own
 * label; a second launch finds the running server, opens a window and ends. If launchd refuses, the old nohup start is used.
 */
function launcherScript(repo, node) {
  const run = `${shQuote(node)} scripts/start.mjs >> "$HOME/Library/Logs/GitSlappin.log" 2>&1`;
  return [
    '#!/bin/sh',
    'case "$0" in /*) self=$0 ;; *) self=$PWD/$0 ;; esac',
    `cd ${shQuote(repo)} || exit 1`,
    `PATH=${shQuote(posix.dirname(node))}:${PATH_TAIL}`,
    'export PATH',
    'mkdir -p "$HOME/Library/Logs"',
    'if [ "$1" = --serve ]; then',
    `  ${run}`,
    '  /bin/launchctl remove "$2"',
    '  exit 0',
    'fi',
    'job="local.gitslappin.$$"',
    '/bin/launchctl submit -l "$job" -- "$self" --serve "$job" && exit 0',
    `nohup ${run} &`,
    'exit 0',
    '',
  ].join('\n');
}

function infoPlist(repo) {
  const entry = (k, v) => `\t<key>${k}</key>\n\t<string>${xmlEscape(v)}</string>\n`;
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
    '<plist version="1.0">\n<dict>\n' +
    entry('CFBundleExecutable', 'GitSlappin') +
    entry('CFBundleIdentifier', 'local.gitslappin') +
    entry('CFBundleName', 'GitSlappin') +
    entry('CFBundlePackageType', 'APPL') +
    entry('CFBundleIconFile', 'gitslappin') +
    entry('GitSlappinRepo', repo) +
    '</dict>\n</plist>\n'
  );
}

/** The icns file: 'icns' + big-endian length + one entry per PNG image (16/32/256 px) copied unchanged from the .ico. */
function buildIcns(icoPath = ICO_PATH) {
  const ico = nodeFs.readFileSync(icoPath);
  if (ico.length < 6 || ico.readUInt16LE(2) !== 1) throw new Error(`${icoPath} is not an .ico file.`);
  const bySize = new Map();
  const count = ico.readUInt16LE(4);
  for (let i = 0; i < count; i++) {
    const e = 6 + 16 * i;
    if (e + 16 > ico.length) break;
    const size = ico[e] === 0 ? 256 : ico[e];
    const len = ico.readUInt32LE(e + 8);
    const off = ico.readUInt32LE(e + 12);
    if (off + len > ico.length) continue;
    const data = ico.subarray(off, off + len);
    if (data.subarray(0, 8).equals(PNG_MAGIC)) bySize.set(size, data);
  }
  const parts = ICNS_TYPES.map(([type, size]) => {
    const data = bySize.get(size);
    if (!data) throw new Error(`${icoPath} has no ${size}x${size} PNG image.`);
    const head = Buffer.alloc(8);
    head.write(type, 0, 'latin1');
    head.writeUInt32BE(8 + data.length, 4);
    return Buffer.concat([head, data]);
  });
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'latin1');
  head.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([head, body]);
}

/** The plan for a repo folder. Writes nothing. Throws on a character that cannot be used. */
export function buildMacPlan({ repo, node, appsDir }) {
  for (const [name, value] of [['repo', repo], ['node', node]]) {
    if (typeof value !== 'string' || value === '' || /[\0\r\n]/.test(value)) {
      throw new Error(`The ${name} path is empty or contains a character that cannot be used in the launcher script.`);
    }
  }
  if (!posix.isAbsolute(posix.normalize(repo)) && !win32.isAbsolute(repo)) throw new Error('The repo path must be absolute.');
  if (posix.dirname(node).includes(':')) throw new Error('The node folder contains ":", which would split PATH in the launcher script.');
  if (XML_ILLEGAL.test(repo)) throw new Error('The repo path contains a character that cannot be stored in Info.plist.');
  const appPath = join(appsDir, APP_NAME);
  return {
    repo,
    node,
    appsDir,
    appPath,
    files: [
      { path: join(appPath, 'Contents', 'MacOS', 'GitSlappin'), mode: 0o755, content: launcherScript(repo, node) },
      { path: join(appPath, 'Contents', 'Resources', 'gitslappin.icns'), mode: 0o644, content: buildIcns() },
      { path: join(appPath, 'Contents', 'Info.plist'), mode: 0o644, content: infoPlist(repo) },
    ],
  };
}

/** Production plist reader: macOS plutil converts any plist flavour to JSON. Throws when it cannot. */
export function readPlistWithPlutil(path) {
  const r = spawnSync(PLUTIL, ['-convert', 'json', '-o', '-', path], { encoding: 'utf8', timeout: 30_000 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`plutil failed (${r.status}): ${String(r.stderr ?? '').trim()}`);
  return JSON.parse(r.stdout);
}

const refuse = (why) => new Error(`Refused: ${why} Nothing was written.`);

/**
 * Writes the planned app. Every check happens before the first write; any refusal writes nothing.
 * Returns { action: 'created' | 'updated' }.
 */
export async function writeMacApp(plan, { fs = nodeFs, readPlist = readPlistWithPlutil } = {}) {
  const app = plan.appPath;
  const contents = join(app, 'Contents');
  const exe = join(contents, 'MacOS', 'GitSlappin');
  const icns = join(contents, 'Resources', 'gitslappin.icns');
  const plist = join(contents, 'Info.plist');
  const parts = [
    [app, true],
    [contents, true],
    [join(contents, 'MacOS'), true],
    [join(contents, 'Resources'), true],
    [plist, false],
    [exe, false],
    [icns, false],
  ];
  const stat = (p) => fs.lstatSync(p, { throwIfNoEntry: false }) ?? null;

  const found = parts.map(([p, isDir]) => ({ p, isDir, st: stat(p) }));
  for (const { p, st } of found) {
    if (st && st.isSymbolicLink()) throw refuse(`${p} is a symbolic link.`);
  }
  for (const { p, st } of found.slice(5)) {
    if (st && st.nlink > 1) throw refuse(`${p} has more than one hard link.`);
  }
  for (const { p, isDir, st } of found) {
    if (st && isDir !== st.isDirectory()) throw refuse(`${p} is not a ${isDir ? 'folder' : 'file'}.`);
  }

  let action = 'created';
  if (found[0].st) {
    action = 'updated';
    if (!found[4].st) throw refuse(`${app} already exists and has no Contents/Info.plist, so it is not a GitSlappin app. If it is a half-written GitSlappin.app, delete it and run the installer again.`);
    let info;
    try {
      info = await readPlist(plist);
    } catch (e) {
      throw refuse(`${plist} could not be read (${e instanceof Error ? e.message : String(e)}).`);
    }
    const other = info && typeof info === 'object' ? info.GitSlappinRepo : undefined;
    if (typeof other !== 'string' || other === '') throw refuse(`${plist} has no GitSlappinRepo, so it is not a GitSlappin app.`);
    let same = false;
    try {
      same = fs.realpathSync.native(other) === fs.realpathSync.native(plan.repo);
    } catch {
      same = false;
    }
    if (!same) throw refuse(`${app} already exists and belongs to ${other}, not ${plan.repo}.`);
  }

  fs.mkdirSync(plan.appsDir, { recursive: true });
  for (const f of plan.files) {
    fs.mkdirSync(dirname(f.path), { recursive: true });
    // Always a Buffer so the file content is never mistaken for a path.
    fs.writeFileSync(f.path, Buffer.from(f.content), { mode: f.mode });
    if (f.mode !== undefined) fs.chmodSync(f.path, f.mode);
  }
  return { action };
}

/** Homebrew's versioned Cellar path changes on every upgrade; prefer the stable symlinked node when it exists. */
export function stableNodePath(execPath, exists = nodeFs.existsSync) {
  const m = /^(\/opt\/homebrew|\/usr\/local)\/Cellar\/node(@\d+)?\/[^/]+\/bin\/node$/.exec(execPath);
  if (!m) return execPath;
  const stable = m[2] ? `${m[1]}/opt/node${m[2]}/bin/node` : `${m[1]}/bin/node`;
  return exists(stable) ? stable : execPath;
}

export async function main(argv) {
  const dryRun = argv.includes('--dry-run');
  const value = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : undefined;
  };
  const repo = resolve(value('--repo') ?? resolve(HERE, '..'));
  const appsDir = value('--apps-dir') ?? join(homedir(), 'Applications');
  const plan = buildMacPlan({ repo, node: stableNodePath(process.execPath, nodeFs.existsSync), appsDir });
  if (dryRun) {
    const files = plan.files.map((f) => ({ ...f, content: typeof f.content === 'string' ? f.content : `<${f.content.length} bytes>` }));
    console.log(JSON.stringify({ dryRun: true, ...plan, files }, null, 2));
    return 0;
  }
  try {
    const { action } = await writeMacApp(plan, { readPlist: readPlistWithPlutil });
    console.log(`${action === 'updated' ? 'Updated' : 'Created'} ${plan.appPath}`);
    return 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
