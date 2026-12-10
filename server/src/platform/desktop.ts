import { win32 } from 'node:path';

/*
 * Spawn plans for the desktop actions (open terminal, open folder, open a file). The platform, the environment and the disk checks are all injected,
 * so the darwin branches are unit-tested on Windows. Every program is an absolute path; nothing goes through a shell or PATH.
 * null = "Not available on this server." (the program to start does not exist, or a bundle-shaped root cannot take a terminal).
 */

export type Plan = { file: string; args: string[]; verbatim?: boolean };

export interface DesktopPlatform {
  terminal(root: string): Plan | null;
  folder(root: string): Plan | null;
  file(how: 'default' | 'show', abs: string): Plan | null;
  /** darwin: the file has an execute bit (lstat, so a link is judged as itself). win32: always false, lstat is never called. */
  runsAsProgram(abs: string): boolean;
}

const sysRoot = (env: NodeJS.ProcessEnv): string => env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows';
/** Absolute paths only: a bare exe name with cwd = a repo could run a program planted in that repo (V6 audit security 1). */
export const powershellPath = (env: NodeJS.ProcessEnv): string => win32.join(sysRoot(env), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
export const explorerPath = (env: NodeJS.ProcessEnv): string => win32.join(sysRoot(env), 'explorer.exe');

const MAC_OPEN = '/usr/bin/open';
const MAC_TERMINAL = '/System/Applications/Utilities/Terminal.app';
const MAC_FINDER = '/System/Library/CoreServices/Finder.app';
const BUNDLE_EXT: readonly string[] = ['.app', '.bundle', '.framework', '.plugin', '.kext', '.prefpane', '.appex', '.xpc', '.saver', '.qlgenerator', '.mdimporter', '.action', '.workflow', '.component'];

export function desktopPlatform(o: { platform: NodeJS.Platform; env: NodeJS.ProcessEnv; exists: (absPath: string) => boolean; lstat: (absPath: string) => { mode: number } }): DesktopPlatform {
  if (o.platform === 'win32') {
    const run = (file: string, args: string[], verbatim = false): Plan | null => (o.exists(file) ? { file, args, ...(verbatim ? { verbatim: true } : {}) } : null);
    return {
      terminal: () => run(powershellPath(o.env), ['-NoExit']),
      folder: () => run(explorerPath(o.env), ['.']),
      file: (how, abs) => run(explorerPath(o.env), [how === 'show' ? `/select,"${abs}"` : `"${abs}"`], true),
      runsAsProgram: () => false,
    };
  }
  if (o.platform === 'darwin') {
    const bundleShaped = (root: string): boolean => {
      const name = root.slice(Math.max(root.lastIndexOf('/'), root.lastIndexOf('\\')) + 1).toLowerCase();
      return BUNDLE_EXT.some((ext) => name.endsWith(ext)) || o.exists(`${root}/Contents/Info.plist`);
    };
    return {
      terminal: (root) => (bundleShaped(root) || !o.exists(MAC_TERMINAL) ? null : { file: MAC_OPEN, args: ['-a', MAC_TERMINAL, root] }),
      folder: (root) => (!o.exists(MAC_FINDER) ? null : { file: MAC_OPEN, args: bundleShaped(root) ? ['-R', root] : ['-a', MAC_FINDER, root] }),
      file: (how, abs) => ({ file: MAC_OPEN, args: how === 'show' ? ['-R', abs] : [abs] }),
      runsAsProgram: (abs) => (o.lstat(abs).mode & 0o111) !== 0,
    };
  }
  const none = (): null => null;
  return { terminal: none, folder: none, file: none, runsAsProgram: () => false };
}
