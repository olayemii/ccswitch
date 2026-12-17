// Claude Code runs the `statusLine` command from settings.json and shows its
// output at the bottom of every session. Pointing it at `ccswitch prompt` is
// what keeps the active account on screen while a conversation is running.
export const STATUSLINE_COMMAND = 'ccswitch prompt --account'

export type StatusLineResult = 'installed' | 'present' | 'other' | 'removed' | 'absent'

function isOurs(statusLine: unknown): boolean {
  const cmd = (statusLine as { command?: unknown } | null | undefined)?.command
  return typeof cmd === 'string' && /(^|[\s/])ccswitch prompt\b/.test(cmd)
}

// Add our status line. A status line the user set up themselves is left alone
// ('other') unless `force` is given.
export function addStatusLine(settings: any, force = false): { settings: any; result: StatusLineResult } {
  const current = settings?.statusLine
  if (isOurs(current)) return { settings, result: 'present' }
  if (current != null && !force) return { settings, result: 'other' }
  return {
    settings: { ...(settings ?? {}), statusLine: { type: 'command', command: STATUSLINE_COMMAND } },
    result: 'installed',
  }
}

// Remove the status line only if it is ours.
export function removeStatusLine(settings: any): { settings: any; result: StatusLineResult } {
  if (settings?.statusLine == null) return { settings, result: 'absent' }
  if (!isOurs(settings.statusLine)) return { settings, result: 'other' }
  const { statusLine: _drop, ...rest } = settings
  return { settings: rest, result: 'removed' }
}
