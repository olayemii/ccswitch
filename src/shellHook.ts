import path from 'node:path'
import { execFileSync } from 'node:child_process'
import type { Platform } from './types.js'

export type Shell = 'bash' | 'zsh' | 'fish'

export const HOOK_MARKER = '# ccswitch shell integration (ccswitch setup)'

// A child process cannot change its parent shell's environment, so a
// per-terminal switch needs a shell function around the binary. The function
// hands the binary a private temp file (CCSWITCH_SHELL_HOOK); when the user
// picks "this terminal only", the binary writes the variable changes there and
// the function sources it. Prompts still work because stdio is never captured.
const POSIX_SCRIPT = [
  'ccswitch() {',
  '  local hook rc',
  '  hook="$(mktemp "${TMPDIR:-/tmp}/ccswitch.XXXXXX")" || { command ccswitch "$@"; return; }',
  '  CCSWITCH_SHELL_HOOK="$hook" command ccswitch "$@"',
  '  rc=$?',
  '  if [ -s "$hook" ]; then . "$hook"; fi',
  '  rm -f "$hook"',
  '  return $rc',
  '}',
  '# ccuse <name>: shortcut for switching this terminal only.',
  'ccuse() {',
  '  ccswitch --local "$@"',
  '}',
]

const FISH_SCRIPT = [
  'function ccswitch --description "switch Claude Code profile"',
  '  set -l hook (mktemp -t ccswitch.XXXXXX)',
  '  or begin',
  '    command ccswitch $argv',
  '    return',
  '  end',
  '  CCSWITCH_SHELL_HOOK=$hook CCSWITCH_SHELL_SYNTAX=fish command ccswitch $argv',
  '  set -l rc $status',
  '  if test -s $hook',
  '    source $hook',
  '  end',
  '  rm -f $hook',
  '  return $rc',
  'end',
  'function ccuse --description "switch Claude Code profile for this terminal only"',
  '  ccswitch --local $argv',
  'end',
]

export function shellInitScript(shell: Shell): string {
  return (shell === 'fish' ? FISH_SCRIPT : POSIX_SCRIPT).join('\n') + '\n'
}

function shellFromName(name: string | null | undefined): Shell | null {
  const base = path.basename((name ?? '').trim().replace(/^-/, ''))
  return base === 'zsh' || base === 'bash' || base === 'fish' ? base : null
}

export function detectShell(env: NodeJS.ProcessEnv, parentShell?: string | null): Shell | null {
  return shellFromName(parentShell) ?? shellFromName(env.SHELL)
}

export function parentProcessName(plat: Platform, pid: number = process.ppid): string | null {
  if (plat === 'win32') return null
  try {
    return execFileSync('ps', ['-o', 'comm=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null
  } catch {
    return null
  }
}

export function rcFileFor(shell: Shell, env: NodeJS.ProcessEnv, plat: Platform): string {
  const home = env.HOME ?? ''
  if (shell === 'zsh') return path.join(env.ZDOTDIR || home, '.zshrc')
  if (shell === 'fish') return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'fish', 'conf.d', 'ccswitch.fish')
  // macOS terminals start bash as a login shell, which reads .bash_profile, not .bashrc.
  return path.join(home, plat === 'darwin' ? '.bash_profile' : '.bashrc')
}

function hookLine(shell: Shell): string {
  return shell === 'fish'
    ? 'command ccswitch shellinit fish | source'
    : `eval "$(command ccswitch shellinit ${shell})"`
}

// Return the rc file content with the hook installed, or null if nothing needs
// to change. Appending with `echo … >> ~/.zshrc` glues the hook onto the last
// line when the file has no trailing newline, which silently breaks both lines;
// this always starts a fresh line, and repairs a hook that was glued that way.
export function addHookLine(content: string, shell: Shell): string | null {
  const glued = /(\S)(eval "\$\((?:command )?ccswitch shellinit)/
  if (glued.test(content)) return content.replace(glued, '$1\n$2')
  if (content.includes('ccswitch shellinit')) return null
  let base = content
  if (base !== '' && !base.endsWith('\n')) base += '\n'
  if (base !== '') base += '\n'
  return `${base}${HOOK_MARKER}\n${hookLine(shell)}\n`
}
