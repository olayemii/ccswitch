import { describe, it, expect } from 'vitest'
import { detectShellProfile, isolatedSignedIn, pickerOptions } from '../src/scope.js'
import { buildShellSwitch, buildShellUnset } from '../src/envexport.js'
import { paths } from '../src/platform.js'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path, { join } from 'node:path'
import type { Profile } from '../src/types.js'

const profiles: Profile[] = [
  { name: 'home', type: 'login', env: {} },
  { name: 'work', type: 'login', env: {}, configDir: '/h/.ccswitch/homes/work' },
]

describe('detectShellProfile', () => {
  it('is null when the shell has no per-terminal profile', () => {
    expect(detectShellProfile({}, profiles)).toBeNull()
  })
  it('reads CCSWITCH_PROFILE', () => {
    expect(detectShellProfile({ CCSWITCH_PROFILE: 'home' }, profiles)).toBe('home')
  })
  it('ignores a CCSWITCH_PROFILE that no longer exists', () => {
    expect(detectShellProfile({ CCSWITCH_PROFILE: 'gone' }, profiles)).toBeNull()
  })
  it('falls back to matching CLAUDE_CONFIG_DIR against an isolated profile', () => {
    expect(detectShellProfile({ CLAUDE_CONFIG_DIR: '/h/.ccswitch/homes/work' }, profiles)).toBe('work')
  })
})

describe('isolatedSignedIn', () => {
  it('is true only when the isolated config has a cached account', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccs-scope-'))
    expect(isolatedSignedIn(dir)).toBe(false)
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ mcpServers: {} }))
    expect(isolatedSignedIn(dir)).toBe(false)
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'a@b' } }))
    expect(isolatedSignedIn(dir)).toBe(true)
  })
})

describe('buildShellSwitch', () => {
  it('clears every managed variable first, then applies the profile and records its name', () => {
    const out = buildShellSwitch({ name: 'k', type: 'api-key', env: {} }, 'sk-1', 'posix').split('\n')
    expect(out).toContain('unset CLAUDE_CONFIG_DIR')
    expect(out).toContain('unset AWS_BEARER_TOKEN_BEDROCK')
    expect(out.indexOf('unset ANTHROPIC_API_KEY')).toBeLessThan(out.indexOf("export ANTHROPIC_API_KEY='sk-1'"))
    expect(out[out.length - 1]).toBe("export CCSWITCH_PROFILE='k'")
  })
  it('fish syntax uses set -e / set -gx and fish quoting', () => {
    const out = buildShellSwitch({ name: 'k', type: 'api-key', env: {} }, "a'b\\c", 'fish')
    expect(out).toContain('set -e ANTHROPIC_API_KEY')
    expect(out).toContain("set -gx ANTHROPIC_API_KEY 'a\\'b\\\\c'")
    expect(out).toContain("set -gx CCSWITCH_PROFILE 'k'")
    expect(out).not.toMatch(/^(unset|export) /m)
  })
  it('buildShellUnset clears CCSWITCH_PROFILE too', () => {
    expect(buildShellUnset('posix')).toContain('unset CCSWITCH_PROFILE')
    expect(buildShellUnset('fish')).toContain('set -e CCSWITCH_PROFILE')
  })
})

describe('paths with an isolated CLAUDE_CONFIG_DIR', () => {
  it('still points at the main config, so a machine-wide switch from an isolated shell hits the right files', () => {
    const p = paths({ HOME: '/h', CLAUDE_CONFIG_DIR: path.join('/h', '.ccswitch', 'homes', 'work') }, 'linux')
    expect(p.claudeConfigDir).toBe(path.join('/h', '.claude'))
    expect(p.claudeJsonFile).toBe(path.join('/h', '.claude.json'))
  })
  it('still honours a CLAUDE_CONFIG_DIR that is not a ccswitch home', () => {
    const p = paths({ HOME: '/h', CLAUDE_CONFIG_DIR: '/custom' }, 'linux')
    expect(p.claudeConfigDir).toBe('/custom')
  })
})

describe('pickerOptions', () => {
  const labels = (active: string | undefined, shell: string | null) =>
    pickerOptions(profiles, active, shell).options.map((o) => o.label)

  it('marks the machine-wide profile and starts the cursor on it', () => {
    const r = pickerOptions(profiles, 'home', null)
    expect(r.options.map((o) => o.label)).toEqual(['home (login)  ← active', 'work (login)'])
    expect(r.initialValue).toBe('home')
  })
  it('marks both when this terminal has its own profile', () => {
    const r = pickerOptions(profiles, 'home', 'work')
    expect(r.options.map((o) => o.label)).toEqual([
      'home (login)  ← active everywhere else',
      'work (login)  ← active in this terminal',
    ])
    expect(r.initialValue).toBe('work')
  })
  it('uses the plain mark when the terminal profile is also the machine-wide one', () => {
    expect(labels('work', 'work')).toEqual(['home (login)', 'work (login)  ← active'])
  })
  it('marks nothing when no profile is active', () => {
    const r = pickerOptions(profiles, undefined, null)
    expect(r.options.map((o) => o.label)).toEqual(['home (login)', 'work (login)'])
    expect(r.initialValue).toBeUndefined()
  })
  it('ignores an active pointer to a profile that no longer exists', () => {
    expect(pickerOptions(profiles, 'gone', null).initialValue).toBeUndefined()
  })
  it('shows the signed-in account of a login profile as the hint', () => {
    const withAccount: Profile[] = [
      { name: 'home', type: 'login', env: {}, oauthAccount: { emailAddress: 'a@b.co', organizationName: 'Acme' } },
      { name: 'key', type: 'api-key', env: {} },
    ]
    const r = pickerOptions(withAccount, 'home', null)
    expect(r.options[0].hint).toBe('a@b.co — Acme')
    expect(r.options[1]).not.toHaveProperty('hint')
  })
})
