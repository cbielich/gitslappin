import { describe, expect, it } from 'vitest';
import { DARWIN_OPEN_DENY, DEFAULT_OPEN_DENY, isProgramFileType, resolveEditor, resolveEditorMac } from './fileOpen';

/*
 * Commit File Menu and Editor, P1 S5 + section 8. Pure unit tests, no disk and no process (the `exists` check is injected).
 * Contract the builder must provide in server/src/git/fileOpen.ts:
 *   export const DEFAULT_OPEN_DENY: readonly string[]                       the fixed list of section 8 (lowercase, each with its leading dot)
 *   export function isProgramFileType(name: string, pathext?: string): boolean
 *       name = a repo-relative path or a bare file name; only the LAST path segment counts ('/' separated).
 *       extension = text from the last '.' of that segment after trailing dots and spaces are stripped, lowercased.
 *       true when the extension is in DEFAULT_OPEN_DENY or in `pathext` (a %PATHEXT% string: ';' separated, compared lowercased, empty entries ignored).
 *       no extension -> false.
 *   export function resolveEditor(value: string, env: NodeJS.ProcessEnv, exists: (absPath: string) => boolean):
 *       { ok: true; file: string } | { ok: false; error: string }
 *       value '' (or only spaces) or 'code' -> VS Code Code.exe from the first existing of
 *         %LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe, %ProgramFiles%\Microsoft VS Code\Code.exe
 *       otherwise value must be an absolute Windows path to an .exe that `exists`; .cmd/.bat (and anything not .exe) is refused.
 *       error for a missing configured editor contains 'The configured external editor was not found' (GitKraken ErrorMessage-ExternalEditorNotFound).
 * UNVERIFIED: the VS Code install folders are my knowledge of VS Code's installers, not read from this repo; the list in section 8 ends ".cer .crt." where the last dot is read as the end of the sentence.
 */

// Section 8 list, verbatim from "Commit File Menu and Editor.md" (".crt." read as ".crt").
const SPEC_DENY =
  '.exe .com .bat .cmd .ps1 .psm1 .psd1 .ps1xml .psc1 .vb .vbs .vbe .js .jse .ws .wsf .wsh .wsc .msi .msp .mst .lnk .url .website .hta .scr .cpl .jar .reg .pif .application .appref-ms .gadget .msc .scf .inf .xll .appx .appxbundle .msix .msixbundle .diagcab .rdp .settingcontent-ms .library-ms .search-ms .searchconnector-ms .docm .dotm .xlsm .xltm .xlam .pptm .potm .ppam .sldm .chm .hlp .iqy .slk .sct .shs .mde .mda .ade .adp .accde .py .pyw .sh .cer .crt'.split(
    ' ',
  );
const PATHEXT = '.COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC';

describe('DEFAULT_OPEN_DENY', () => {
  it('holds every extension of section 8, lowercase with its dot', () => {
    expect(SPEC_DENY.length).toBe(72); // guards my own copy of the list
    for (const ext of SPEC_DENY) expect(DEFAULT_OPEN_DENY, ext).toContain(ext);
    for (const ext of DEFAULT_OPEN_DENY) expect(ext).toBe(ext.toLowerCase());
  });
});

describe('isProgramFileType: the fixed deny list', () => {
  it.each(SPEC_DENY)('refuses %s (no PATHEXT needed)', (ext) => {
    expect(isProgramFileType(`file${ext}`, '')).toBe(true);
    expect(isProgramFileType(`some/dir/file${ext}`, '')).toBe(true);
    expect(isProgramFileType(`file${ext}`)).toBe(true); // pathext omitted
  });

  it.each(['.mshxml', '.jnlp', '.themepack', '.iso', '.vhdx', '.mhtml'])('refuses the later deny addition %s (also upper case and with a trailing dot)', (ext) => {
    expect(isProgramFileType(`file${ext}`, '')).toBe(true);
    expect(isProgramFileType(`dir/file${ext.toUpperCase()}`, '')).toBe(true);
    expect(isProgramFileType(`file${ext}.`, '')).toBe(true);
    expect(DEFAULT_OPEN_DENY).toContain(ext);
  });

  it('case does not matter', () => {
    for (const n of ['RUN.EXE', 'Run.Exe', 'x.PS1', 'x.Bat', 'a/b/SETUP.MSI', 'x.Appref-MS', 'x.SETTINGCONTENT-MS', 'macro.DOCM']) expect(isProgramFileType(n, ''), n).toBe(true);
  });

  it('trailing dots and spaces are stripped first (Windows ignores them)', () => {
    for (const n of ['run.exe.', 'run.exe..', 'run.exe ', 'run.exe  ', 'run.exe. ', 'run.exe . ', 'run.exe .', 'x.PS1.', 'dir/x.cmd. .', 'x.lnk ']) expect(isProgramFileType(n, ''), JSON.stringify(n)).toBe(true);
    // stripping must not invent a program type
    for (const n of ['notes.txt.', 'notes.txt ', 'notes.txt. .']) expect(isProgramFileType(n, ''), JSON.stringify(n)).toBe(false);
  });

  it('only the last extension counts', () => {
    for (const n of ['run.exe.txt', 'report.exe.bak', 'a.cmd.pdf', 'archive.js.map']) expect(isProgramFileType(n, ''), n).toBe(false);
    for (const n of ['readme.txt.exe', 'a.pdf.cmd', 'x.tar.sh']) expect(isProgramFileType(n, ''), n).toBe(true);
  });

  it('only the last path segment counts (a program-looking folder name does not matter)', () => {
    expect(isProgramFileType('tools.exe/README', '')).toBe(false);
    expect(isProgramFileType('build.cmd/notes.txt', '')).toBe(false);
    expect(isProgramFileType('a.b/c.d/readme', '')).toBe(false);
    expect(isProgramFileType('tools.d/run.exe', '')).toBe(true);
  });

  it('whole extensions are compared, not prefixes or suffixes', () => {
    for (const n of ['a.json', 'a.jsx', 'a.pyc', 'a.shx', 'a.ps1x', 'a.exe2', 'a.cmdx', 'a.xexe', 'a.mjs', 'a.ts', 'a.shell', 'a.comx', 'a.hlpx', 'a.regx']) expect(isProgramFileType(n, ''), n).toBe(false);
  });
});

describe('isProgramFileType: allowed files', () => {
  it('files with no extension are allowed (Windows asks which app)', () => {
    for (const n of ['README', 'Makefile', 'LICENSE', 'dir.exe/README', 'a/b/Dockerfile', 'noext.', 'noext ']) expect(isProgramFileType(n, ''), JSON.stringify(n)).toBe(false);
  });

  it('everyday document, image and source types are allowed', () => {
    for (const n of ['a.txt', 'a.md', 'a.pdf', 'a.docx', 'a.xlsx', 'a.pptx', 'a.png', 'a.jpg', 'a.svg', 'a.zip', 'a.csv', 'a.json', 'a.html', 'a.css', 'a.ts', 'a.tsx', 'a.cs', 'a.java', '.gitignore', '.env']) {
      expect(isProgramFileType(n, ''), n).toBe(false);
    }
  });
});

describe('isProgramFileType: %PATHEXT%', () => {
  it('an extension that is only in PATHEXT is refused (case-insensitive)', () => {
    expect(isProgramFileType('x.foo', '')).toBe(false); // control: not in the fixed list
    expect(isProgramFileType('x.foo', '.COM;.FOO')).toBe(true);
    expect(isProgramFileType('x.FOO', '.com;.foo')).toBe(true);
    expect(isProgramFileType('x.foo.', '.COM;.FOO')).toBe(true);
    expect(isProgramFileType('x.bar', '.COM;.FOO')).toBe(false);
  });

  it('the usual Windows PATHEXT does not make ordinary files refused', () => {
    for (const n of ['a.txt', 'a.pdf', 'a.docx', 'README', 'a.json']) expect(isProgramFileType(n, PATHEXT), n).toBe(false);
    expect(isProgramFileType('a.wsh', PATHEXT)).toBe(true);
  });

  it('empty and odd PATHEXT entries are ignored: they never refuse an extension-less file', () => {
    for (const pe of ['', ';', ';;', ' ; ;', '.COM;;.FOO;', undefined]) {
      expect(isProgramFileType('README', pe), JSON.stringify(pe)).toBe(false);
      expect(isProgramFileType('a.txt', pe), JSON.stringify(pe)).toBe(false);
    }
    expect(isProgramFileType('x.foo', '.COM;;.FOO;')).toBe(true);
  });
});

describe.skipIf(process.platform !== 'win32')('resolveEditor', () => {
  const env: NodeJS.ProcessEnv = { LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' };
  const USER_CODE = 'C:\\Users\\tester\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe';
  const SYSTEM_CODE = 'C:\\Program Files\\Microsoft VS Code\\Code.exe';
  const existsOnly = (...paths: string[]) => {
    const seen: string[] = [];
    const fn = (p: string): boolean => {
      seen.push(p);
      return paths.some((x) => x.toLowerCase() === p.toLowerCase());
    };
    return { fn, seen };
  };

  it('empty value and "code" both mean VS Code from the standard install folders (user install first)', () => {
    for (const value of ['', '   ', 'code']) {
      expect(resolveEditor(value, env, existsOnly(USER_CODE).fn), JSON.stringify(value)).toEqual({ ok: true, file: USER_CODE });
      expect(resolveEditor(value, env, existsOnly(SYSTEM_CODE).fn), JSON.stringify(value)).toEqual({ ok: true, file: SYSTEM_CODE });
      expect(resolveEditor(value, env, existsOnly(USER_CODE, SYSTEM_CODE).fn), JSON.stringify(value)).toEqual({ ok: true, file: USER_CODE });
    }
  });

  it('VS Code not installed: not ok, with a message (never a bare "code" to be found through PATH or the cwd)', () => {
    for (const value of ['', 'code']) {
      const r = resolveEditor(value, env, () => false);
      expect(r.ok, value).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
    }
  });

  it('only absolute paths are ever checked for existence', () => {
    const probe = existsOnly(USER_CODE);
    resolveEditor('', env, probe.fn);
    resolveEditor('C:\\Tools\\edit.exe', env, probe.fn);
    expect(probe.seen.length).toBeGreaterThan(0);
    for (const p of probe.seen) expect(/^[a-zA-Z]:\\/.test(p), p).toBe(true);
  });

  it('an absolute .exe that exists is used as is (extension case does not matter)', () => {
    const exe = 'C:\\Tools\\My Editor\\edit.exe';
    expect(resolveEditor(exe, env, existsOnly(exe).fn)).toEqual({ ok: true, file: exe });
    const upper = 'C:\\Tools\\EDIT.EXE';
    expect(resolveEditor(upper, env, existsOnly(upper).fn)).toEqual({ ok: true, file: upper });
  });

  it('an absolute .exe that does not exist: not ok, "The configured external editor was not found"', () => {
    const r = resolveEditor('C:\\Tools\\missing.exe', env, () => false);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('The configured external editor was not found');
  });

  it('.cmd and .bat are refused even when they exist (they would need a shell)', () => {
    for (const p of ['C:\\Tools\\edit.cmd', 'C:\\Tools\\edit.bat', 'C:\\Tools\\EDIT.CMD', 'C:\\Tools\\edit.cmd.', 'C:\\Tools\\edit.cmd ', 'C:\\Tools\\edit.bat. .', 'C:\\Tools\\edit.exe.cmd']) {
      const r = resolveEditor(p, env, () => true);
      expect(r.ok, p).toBe(false);
    }
  });

  it('anything that is not an .exe is refused even when it exists', () => {
    for (const p of ['C:\\Tools\\edit.com', 'C:\\Tools\\edit.ps1', 'C:\\Tools\\edit.lnk', 'C:\\Tools\\edit', 'C:\\Tools\\edit.exe.txt', 'C:\\Tools\\edit.js']) {
      expect(resolveEditor(p, env, () => true).ok, p).toBe(false);
    }
  });

  it('relative paths and bare names are refused (only "code" and absolute paths are accepted)', () => {
    for (const p of ['notepad', 'notepad.exe', 'tools\\edit.exe', '.\\edit.exe', '..\\edit.exe', 'edit.exe', '\\edit.exe', 'C:edit.exe', 'subl']) {
      const r = resolveEditor(p, env, () => true);
      expect(r.ok, p).toBe(false);
    }
  });
});

/*
 * ===================================================================================================================================
 * macOS Support, P1, Design 2 and 3 (spec "macOS Support.md"). All pure, run on Windows (exists is injected, the platform is a parameter).
 * Contract chosen by the test author (the spec fixes names, inputs and the spawn lines but not the return shapes or the isProgramFileType signature):
 *   export const DARWIN_OPEN_DENY: readonly string[]                lowercase, each with its leading dot (the 47 extensions of spec section 3)
 *   export function isProgramFileType(name, pathext?, platform?: NodeJS.Platform): boolean
 *       platform 'darwin' -> true for DEFAULT_OPEN_DENY or DARWIN_OPEN_DENY (same last-segment / trailing-dot-and-space / lowercase rules as today)
 *       platform omitted or anything else -> exactly today's behaviour (the 2-argument tests above stay valid). Never reads process.platform.
 *   export function resolveEditorMac(value: string, home: string, exists: (absPath: string) => boolean):
 *       { ok: true; file: string; args: string[] } | { ok: false; error: string }
 *       args = the arguments that go BEFORE the file's absolute path (the route appends the path):
 *         VS Code or an existing .app  -> { file: '/usr/bin/open', args: ['-a', <bundle>] }
 *         an existing program file     -> { file: <value>, args: [] }
 * UNVERIFIED: the isProgramFileType third parameter and the { file, args } result shape are my choice; the spec gives only the spawn lines.
 * ===================================================================================================================================
 */

// Spec section 3, verbatim.
const SPEC_DARWIN_DENY =
  '.app .command .tool .terminal .term .workflow .action .scpt .scptd .applescript .osa .pkg .mpkg .dmg .xip .webloc .inetloc .fileloc .afploc .ftploc .mailloc .vnc .vncloc .shortcut .prefpane .kext .osax .plugin .bundle .framework .dylib .saver .qlgenerator .mdimporter .mobileconfig .configprofile .zsh .bash .csh .ksh .tcsh .fish .pl .rb .php .lua .tcl .sparseimage .sparsebundle .cdr'.split(
    ' ',
  );

describe('DARWIN_OPEN_DENY', () => {
  it('holds every extension of spec section 3, lowercase with its dot', () => {
    expect(SPEC_DARWIN_DENY.length).toBe(50); // guards my own copy of the list (47 + .sparseimage .sparsebundle .cdr)
    for (const ext of SPEC_DARWIN_DENY) expect(DARWIN_OPEN_DENY, ext).toContain(ext);
    for (const ext of DARWIN_OPEN_DENY) expect(ext).toBe(ext.toLowerCase());
  });
});

describe('isProgramFileType on darwin (the platform is a parameter, never process.platform)', () => {
  it.each(SPEC_DARWIN_DENY)('refuses %s: plain, nested, upper case, trailing dot, trailing space', (ext) => {
    expect(isProgramFileType(`file${ext}`, '', 'darwin')).toBe(true);
    expect(isProgramFileType(`some/dir/file${ext}`, '', 'darwin')).toBe(true);
    expect(isProgramFileType(`dir/FILE${ext.toUpperCase()}`, '', 'darwin')).toBe(true);
    expect(isProgramFileType(`Mixed${ext[0]}${ext.slice(1, 2).toUpperCase()}${ext.slice(2)}`, '', 'darwin')).toBe(true);
    expect(isProgramFileType(`file${ext}.`, '', 'darwin')).toBe(true);
    expect(isProgramFileType(`file${ext}..`, '', 'darwin')).toBe(true);
    expect(isProgramFileType(`file${ext} `, '', 'darwin')).toBe(true);
    expect(isProgramFileType(`file${ext}. .`, '', 'darwin')).toBe(true);
  });

  it('the deny decision follows the injected platform: every darwin-only extension is refused for darwin and allowed for win32 and for no platform', () => {
    let checked = 0;
    for (const ext of SPEC_DARWIN_DENY) {
      if (DEFAULT_OPEN_DENY.includes(ext)) continue; // the shared list refuses these everywhere
      checked++;
      expect(isProgramFileType(`x${ext}`, '', 'darwin'), ext).toBe(true);
      expect(isProgramFileType(`x${ext}`, '', 'win32'), ext).toBe(false);
      expect(isProgramFileType(`x${ext}`, ''), ext).toBe(false);
      expect(isProgramFileType(`x${ext}`), ext).toBe(false);
    }
    expect(checked).toBeGreaterThan(40); // not an empty-loop pass
  });

  it('darwin also refuses everything in DEFAULT_OPEN_DENY', () => {
    for (const ext of DEFAULT_OPEN_DENY) expect(isProgramFileType(`file${ext}`, '', 'darwin'), ext).toBe(true);
    for (const n of ['run.EXE', 'x.Ps1', 'a/setup.MSI', 'x.sh', 'x.py', 'x.js', 'x.jar', 'x.iso']) expect(isProgramFileType(n, '', 'darwin'), n).toBe(true);
  });

  it('only the last extension and the last path segment count', () => {
    for (const n of ['run.command.txt', 'x.app.bak', 'a.pkg.pdf', 'tools.app/README', 'build.command/notes.txt', 'My.app/Contents/readme.md']) expect(isProgramFileType(n, '', 'darwin'), n).toBe(false);
    for (const n of ['readme.txt.command', 'a.pdf.pkg', 'x.tar.zsh', 'docs.d/run.command']) expect(isProgramFileType(n, '', 'darwin'), n).toBe(true);
  });

  it('whole extensions are compared, not prefixes or suffixes', () => {
    for (const n of ['a.commands', 'a.apps', 'a.pkgs', 'a.plx', 'a.rbx', 'a.pls', 'a.xapp', 'a.dmgx', 'a.scripts', 'a.php3x', 'a.lual']) expect(isProgramFileType(n, '', 'darwin'), n).toBe(false);
  });

  it('files with no extension and everyday types are allowed', () => {
    for (const n of ['README', 'Makefile', 'LICENSE', 'noext.', 'noext ', 'dir.app/README', 'a.txt', 'a.md', 'a.pdf', 'a.docx', 'a.png', 'a.jpg', 'a.json', 'a.html', 'a.ts', 'a.swift', 'a.plist', '.gitignore']) {
      expect(isProgramFileType(n, '', 'darwin'), JSON.stringify(n)).toBe(false);
    }
  });
});

describe('resolveEditorMac', () => {
  const HOME = '/Users/tester';
  const VSCODE = '/Applications/Visual Studio Code.app';
  const VSCODE_USER = '/Users/tester/Applications/Visual Studio Code.app';
  const NOT_FOUND = 'The configured external editor was not found';
  const MUST_BE_ABSOLUTE = 'The configured external editor must be the absolute path of an app or program.';
  const macExists = (...paths: string[]) => {
    const seen: string[] = [];
    const fn = (p: string): boolean => {
      seen.push(p);
      return paths.includes(p);
    };
    return { fn, seen };
  };

  it('empty value and "code" both mean VS Code: /Applications first, then ~/Applications; spawned as open -a <bundle>', () => {
    for (const value of ['', '   ', 'code']) {
      expect(resolveEditorMac(value, HOME, macExists(VSCODE).fn), JSON.stringify(value)).toEqual({ ok: true, file: '/usr/bin/open', args: ['-a', VSCODE] });
      expect(resolveEditorMac(value, HOME, macExists(VSCODE_USER).fn), JSON.stringify(value)).toEqual({ ok: true, file: '/usr/bin/open', args: ['-a', VSCODE_USER] });
      expect(resolveEditorMac(value, HOME, macExists(VSCODE, VSCODE_USER).fn), JSON.stringify(value)).toEqual({ ok: true, file: '/usr/bin/open', args: ['-a', VSCODE] });
    }
  });

  it('VS Code not installed: not ok with "The configured external editor was not found" (never a bare "code" looked up through PATH)', () => {
    for (const value of ['', 'code']) {
      const r = resolveEditorMac(value, HOME, () => false);
      expect(r.ok, value).toBe(false);
      if (!r.ok) expect(r.error, value).toContain(NOT_FOUND);
    }
  });

  it('only absolute paths are ever checked for existence', () => {
    const probe = macExists(VSCODE);
    resolveEditorMac('', HOME, probe.fn);
    resolveEditorMac('/Applications/Sublime Text.app', HOME, probe.fn);
    resolveEditorMac('subl', HOME, probe.fn);
    resolveEditorMac('./edit', HOME, probe.fn);
    expect(probe.seen.length).toBeGreaterThan(0);
    for (const p of probe.seen) expect(p.startsWith('/'), p).toBe(true);
  });

  it('an absolute path to an existing .app is started as open -a <path> (spaces survive, one argument)', () => {
    for (const app of ['/Applications/Sublime Text.app', '/Users/tester/Applications/Zed.app', '/Applications/My Editor.app']) {
      expect(resolveEditorMac(app, HOME, macExists(app).fn), app).toEqual({ ok: true, file: '/usr/bin/open', args: ['-a', app] });
    }
  });

  it('a trailing slash on an existing .app is stripped: open -a <path without the slash>, never the bundle spawned directly', () => {
    for (const [value, app] of [['/Applications/Foo.app/', '/Applications/Foo.app'], ['/Applications/Sublime Text.app/', '/Applications/Sublime Text.app']] as const) {
      const r = resolveEditorMac(value, HOME, macExists(value, app).fn);
      expect(r, value).toEqual({ ok: true, file: '/usr/bin/open', args: ['-a', app] });
      expect(r.ok && r.file === value, value).toBe(false);
    }
    // only the slashed form exists on disk (as the injected exists sees it): still resolved as an app
    expect(resolveEditorMac('/Applications/Foo.app/', HOME, macExists('/Applications/Foo.app/').fn)).toEqual({ ok: true, file: '/usr/bin/open', args: ['-a', '/Applications/Foo.app'] });
  });

  it('an absolute path to an existing program file is spawned directly (no open, no leading arguments)', () => {
    for (const exe of ['/usr/local/bin/subl', '/opt/homebrew/bin/code', '/Users/tester/bin/my edit']) {
      expect(resolveEditorMac(exe, HOME, macExists(exe).fn), exe).toEqual({ ok: true, file: exe, args: [] });
    }
  });

  it('an absolute path that does not exist: not ok, NOT_FOUND text (exists was asked about it)', () => {
    for (const p of ['/Applications/Missing.app', '/usr/local/bin/missing']) {
      const probe = macExists();
      const r = resolveEditorMac(p, HOME, probe.fn);
      expect(probe.seen, p).toContain(p);
      expect(r.ok, p).toBe(false);
      if (!r.ok) expect(r.error, p).toContain(NOT_FOUND);
    }
  });

  it('relative paths, bare names, ~, drive paths and backslash paths are refused with the new text, even when "exists" says yes', () => {
    for (const p of ['subl', 'code.app', 'edit', './edit', '../edit', 'tools/edit', 'Applications/Zed.app', '~/bin/edit', '~', 'C:\\Tools\\edit.exe', 'C:/Tools/edit.exe', '\\edit']) {
      const r = resolveEditorMac(p, HOME, () => true);
      expect(r.ok, p).toBe(false);
      if (!r.ok) expect(r.error, p).toBe(MUST_BE_ABSOLUTE);
    }
  });

  it('control characters, quotes and shell-ish characters in the path are refused (BAD_CHARS), even when "exists" says yes', () => {
    for (const p of ['/Applications/a"b.app', '/Applications/a\nb.app', '/Applications/a\u0000b.app', '/Applications/a<b.app', '/Applications/a>b.app', '/Applications/a|b.app', '/Applications/a*b.app', '/Applications/a?b.app', '/bin/ed\titor']) {
      const r = resolveEditorMac(p, HOME, () => true);
      expect(r.ok, JSON.stringify(p)).toBe(false);
    }
  });
});
