import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, lstatSync, existsSync, rmSync, readlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { paths, type Paths } from '../src/platform.js'
import { isolateLoginProfile } from '../src/isolate.js'
import { buildEnvExport } from '../src/envexport.js'

describe('isolateLoginProfile', () => {
  let home: string
  let p: Paths
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'ccs-iso-'))
    p = paths({ HOME: home }, 'darwin')
    mkdirSync(join(p.claudeConfigDir, 'skills', 'a'), { recursive: true })
    mkdirSync(join(p.claudeConfigDir, 'projects'), { recursive: true })
    writeFileSync(join(p.claudeConfigDir, 'settings.json'), '{"theme":"dark"}')
    writeFileSync(join(p.claudeConfigDir, 'CLAUDE.md'), '# rules')
    writeFileSync(join(p.claudeConfigDir, '.credentials.json'), '{"secret":1}')
    writeFileSync(p.claudeJsonFile, JSON.stringify({ oauthAccount: { emailAddress: 'a@b' }, primaryApiKey: 'k', mcpServers: { x: {} }, hasCompletedOnboarding: true }))
  })

  it('symlinks shared config, never credentials, and seeds .claude.json without auth', () => {
    const r = isolateLoginProfile({ name: 'work', type: 'login', env: {} }, p)
    expect(r.configDir).toBe(join(p.homesDir, 'work'))
    for (const e of ['settings.json', 'CLAUDE.md', 'skills', 'projects']) {
      expect(lstatSync(join(r.configDir, e)).isSymbolicLink()).toBe(true)
      expect(readlinkSync(join(r.configDir, e))).toBe(join(p.claudeConfigDir, e))
    }
    expect(existsSync(join(r.configDir, '.credentials.json'))).toBe(false)
    const state = JSON.parse(readFileSync(join(r.configDir, '.claude.json'), 'utf8'))
    expect(state.oauthAccount).toBeUndefined()
    expect(state.primaryApiKey).toBeUndefined()
    expect(state.mcpServers).toEqual({ x: {} })
    expect(state.hasCompletedOnboarding).toBe(true)
  })

  it('is idempotent and keeps an existing login state', () => {
    const r1 = isolateLoginProfile({ name: 'work', type: 'login', env: {} }, p)
    writeFileSync(join(r1.configDir, '.claude.json'), '{"oauthAccount":{"emailAddress":"work@x"}}')
    const r2 = isolateLoginProfile({ name: 'work', type: 'login', env: {}, configDir: r1.configDir }, p)
    expect(r2.linked).toEqual([])
    expect(JSON.parse(readFileSync(join(r1.configDir, '.claude.json'), 'utf8')).oauthAccount.emailAddress).toBe('work@x')
  })

  it('removing the isolated dir leaves the shared config intact', () => {
    const r = isolateLoginProfile({ name: 'work', type: 'login', env: {} }, p)
    rmSync(r.configDir, { recursive: true, force: true })
    expect(readFileSync(join(p.claudeConfigDir, 'settings.json'), 'utf8')).toBe('{"theme":"dark"}')
    expect(existsSync(join(p.claudeConfigDir, 'skills', 'a'))).toBe(true)
  })

  it('makes the profile usable per-shell without a token', () => {
    const r = isolateLoginProfile({ name: 'work', type: 'login', env: {} }, p)
    expect(buildEnvExport({ name: 'work', type: 'login', env: {}, configDir: r.configDir }, null)).toBe(
      `export CLAUDE_CONFIG_DIR='${r.configDir}'`,
    )
  })
})
