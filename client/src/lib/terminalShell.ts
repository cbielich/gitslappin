/** macOS support P2: the server names the unix shell it starts (GET /api/ping terminalShellName, macOS only). Windows gets no name and keeps its labels and shell choice. */

export function terminalTabLabel(shell: string, terminalShellName?: string): string {
  return terminalShellName ?? `${shell}.exe`;
}

/** The PowerShell / Git Bash choice exists only where the server did not name a shell. */
export function showTerminalShellChoice(terminalShellName?: string): boolean {
  return terminalShellName === undefined;
}
