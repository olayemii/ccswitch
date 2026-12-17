import { describe, it, expect } from 'vitest'
import { detectShellProfile, isolatedSignedIn } from '../src/scope.js'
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
