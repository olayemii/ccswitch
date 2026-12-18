// Claude Code runs the `statusLine` command from settings.json and shows its
// output at the bottom of every session. Pointing it at `ccswitch prompt` is
// what keeps the active account on screen while a conversation is running.
export const STATUSLINE_COMMAND = 'ccswitch prompt --account'

// Put in front of a status line command the user already has. It prints
// "profile | " and then lets their command run untouched: ccswitch reads
// nothing from stdin, so their script still receives Claude Code's JSON. When
// no profile is active, or ccswitch is not on PATH, it prints nothing at all.
export const STATUSLINE_PREFIX =
  `__ccs=$(${STATUSLINE_COMMAND} </dev/null 2>/dev/null); [ -n "$__ccs" ] && printf '%s | ' "$__ccs"; `

export type StatusLineResult = 'installed' | 'combined' | 'present' | 'other' | 'removed' | 'restored' | 'absent'

function commandOf(statusLine: unknown): string | null {
  const cmd = (statusLine as { command?: unknown } | null | undefined)?.command
  return typeof cmd === 'string' ? cmd : null
}

// Whether the status line already shows the profile: ours, combined, or a
// script of the user's own that calls `ccswitch prompt`.
function showsProfile(statusLine: unknown): boolean {
  const cmd = commandOf(statusLine)
  return cmd !== null && /(^|[\s/(])ccswitch prompt\b/.test(cmd)
}

// Add the profile to the status line. With none set, ours is installed. With
// one already there, the profile is put in front of it, so the user keeps what
// they had; `force` replaces it instead.
export function addStatusLine(settings: any, force = false): { settings: any; result: StatusLineResult } {
  const current = settings?.statusLine
  if (showsProfile(current)) return { settings, result: 'present' }
  if (current == null || force) {
    return {
      settings: { ...(settings ?? {}), statusLine: { type: 'command', command: STATUSLINE_COMMAND } },
      result: 'installed',
    }
  }
  const cmd = commandOf(current)
  if (cmd === null || cmd.trim() === '') return { settings, result: 'other' }
  return {
    settings: { ...settings, statusLine: { ...current, command: STATUSLINE_PREFIX + cmd } },
    result: 'combined',
  }
}

// Undo exactly what addStatusLine did: drop ours, or strip the prefix and give
// the original back. Anything else, including the user's own script that
// happens to call `ccswitch prompt`, is theirs and is left alone.
export function removeStatusLine(settings: any): { settings: any; result: StatusLineResult } {
  const current = settings?.statusLine
  if (current == null) return { settings, result: 'absent' }
  const cmd = commandOf(current)
  if (cmd !== null && cmd.startsWith(STATUSLINE_PREFIX)) {
    return {
      settings: { ...settings, statusLine: { ...current, command: cmd.slice(STATUSLINE_PREFIX.length) } },
      result: 'restored',
    }
  }
  if (cmd !== null && cmd.trim() === STATUSLINE_COMMAND) {
    const { statusLine: _drop, ...rest } = settings
    return { settings: rest, result: 'removed' }
  }
  return { settings, result: 'other' }
}
