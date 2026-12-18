import { describe, it, expect } from 'vitest'
import { shellInitScript, addHookLine, rcFileFor, detectShell, HOOK_MARKER } from '../src/shellHook.js'

describe('shellInitScript', () => {
  it('bash/zsh: wraps ccswitch so a per-terminal switch can change the calling shell', () => {
    const s = shellInitScript('zsh')
    expect(s).toContain('ccswitch() {')
    expect(s).toContain('CCSWITCH_SHELL_HOOK="$hook" command ccswitch "$@"')
    expect(s).toContain('. "$hook"')
    expect(s).toContain('rm -f "$hook"')
  })
  it('bash/zsh: ccuse is a shortcut for a per-terminal switch', () => {
    const s = shellInitScript('bash')
    expect(s).toContain('ccuse() {')
    expect(s).toContain('ccswitch --local "$@"')
  })
  it('fish: defines both functions in fish syntax, with no unset', () => {
    const s = shellInitScript('fish')
    expect(s).toContain('function ccswitch')
    expect(s).toContain('function ccuse')
    expect(s).toContain('CCSWITCH_SHELL_SYNTAX=fish')
    expect(s).not.toMatch(/^\s*unset /m)
  })
})

describe('addHookLine', () => {
  it('appends the hook on its own line when the file lacks a trailing newline', () => {
    const out = addHookLine('export FOO="bar"', 'zsh')!
    expect(out).toBe(`export FOO="bar"\n\n${HOOK_MARKER}\neval "$(command ccswitch shellinit zsh)"\n`)
  })
  it('does not add blank-line noise when the file already ends with a newline', () => {
    const out = addHookLine('export FOO="bar"\n', 'bash')!
    expect(out).toBe(`export FOO="bar"\n\n${HOOK_MARKER}\neval "$(command ccswitch shellinit bash)"\n`)
  })
  it('handles an empty file', () => {
    expect(addHookLine('', 'zsh')).toBe(`${HOOK_MARKER}\neval "$(command ccswitch shellinit zsh)"\n`)
  })
  it('returns null when a hook is already present (any form)', () => {
    expect(addHookLine('eval "$(ccswitch shellinit)"\n', 'zsh')).toBeNull()
  })
  it('repairs a hook that was glued onto the end of another line', () => {
    const out = addHookLine('export K="v"eval "$(ccswitch shellinit)"\n', 'zsh')
    expect(out).toBe('export K="v"\neval "$(ccswitch shellinit)"\n')
  })
  it('fish: sources the fish script', () => {
    expect(addHookLine('', 'fish')).toBe(`${HOOK_MARKER}\ncommand ccswitch shellinit fish | source\n`)
  })
})

describe('rcFileFor / detectShell', () => {
  it('detects the shell from $SHELL', () => {
    expect(detectShell({ SHELL: '/bin/zsh' })).toBe('zsh')
    expect(detectShell({ SHELL: '/opt/homebrew/bin/fish' })).toBe('fish')
    expect(detectShell({ SHELL: '/bin/bash' })).toBe('bash')
    expect(detectShell({ SHELL: '/bin/tcsh' })).toBeNull()
    expect(detectShell({})).toBeNull()
  })
  it('prefers the shell that is actually running over $SHELL', () => {
    expect(detectShell({ SHELL: '/bin/zsh' }, '-/opt/homebrew/bin/fish')).toBe('fish')
    expect(detectShell({ SHELL: '/bin/zsh' }, 'fish')).toBe('fish')
    expect(detectShell({ SHELL: '/opt/homebrew/bin/fish' }, '-zsh')).toBe('zsh')
    expect(detectShell({}, '/bin/bash')).toBe('bash')
  })
  it('falls back to $SHELL when the parent process is not a known shell', () => {
    expect(detectShell({ SHELL: '/bin/zsh' }, 'node')).toBe('zsh')
    expect(detectShell({ SHELL: '/bin/zsh' }, null)).toBe('zsh')
    expect(detectShell({}, 'node')).toBeNull()
  })
  it('picks the rc file per shell', () => {
    expect(rcFileFor('zsh', { HOME: '/h' }, 'darwin')).toBe('/h/.zshrc')
    expect(rcFileFor('zsh', { HOME: '/h', ZDOTDIR: '/z' }, 'darwin')).toBe('/z/.zshrc')
    expect(rcFileFor('bash', { HOME: '/h' }, 'linux')).toBe('/h/.bashrc')
    expect(rcFileFor('bash', { HOME: '/h' }, 'darwin')).toBe('/h/.bash_profile')
    expect(rcFileFor('fish', { HOME: '/h' }, 'linux')).toBe('/h/.config/fish/conf.d/ccswitch.fish')
    expect(rcFileFor('fish', { HOME: '/h', XDG_CONFIG_HOME: '/x' }, 'linux')).toBe('/x/fish/conf.d/ccswitch.fish')
  })
})
