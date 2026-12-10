import { describe, expect, it } from 'vitest';
import { showTerminalShellChoice, terminalTabLabel } from './terminalShell';

/*
 * macOS support P2 (spec Design 4, Client). The client has no component test harness (vitest collects client/**\/*.test.ts only, no DOM), so the two
 * decisions are pure helpers the builder must create in client/src/lib/terminalShell.ts and use from the components:
 *   terminalTabLabel(shell: 'powershell' | 'bash', terminalShellName?: string): string
 *     TerminalHost.tsx:330 label = terminalShellName ?? `${shell}.exe`
 *   showTerminalShellChoice(terminalShellName?: string): boolean
 *     Preferences.tsx:147-167: the PowerShell / Git Bash row is rendered only when this is true, i.e. when /api/ping gave no terminalShellName.
 * terminalShellName comes from GET /api/ping (api.ts:158 type gains `terminalShellName?: string`).
 */

describe('terminalTabLabel', () => {
  it('uses terminalShellName when the server sent one, whatever the stored shell preference is', () => {
    expect(terminalTabLabel('powershell', 'zsh')).toBe('zsh');
    expect(terminalTabLabel('bash', 'zsh')).toBe('zsh');
    expect(terminalTabLabel('powershell', 'bash')).toBe('bash');
  });

  it('keeps the Windows label when there is no terminalShellName', () => {
    expect(terminalTabLabel('powershell')).toBe('powershell.exe');
    expect(terminalTabLabel('bash')).toBe('bash.exe');
    expect(terminalTabLabel('powershell', undefined)).toBe('powershell.exe');
  });

  it('never adds .exe to a name the server sent', () => {
    expect(terminalTabLabel('powershell', 'zsh')).not.toMatch(/\.exe/);
  });
});

describe('showTerminalShellChoice', () => {
  it('is true without a terminalShellName (Windows: the PowerShell / Git Bash row stays)', () => {
    expect(showTerminalShellChoice()).toBe(true);
    expect(showTerminalShellChoice(undefined)).toBe(true);
  });

  it('is false when a terminalShellName is set (macOS: the row is hidden)', () => {
    expect(showTerminalShellChoice('zsh')).toBe(false);
    expect(showTerminalShellChoice('bash')).toBe(false);
  });
});
