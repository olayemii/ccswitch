import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addStatusLine, removeStatusLine, STATUSLINE_COMMAND } from '../src/statusLine.js'
import { profileAccount } from '../src/scope.js'
import { runCli } from '../src/cli.js'
import { paths } from '../src/platform.js'
import { saveProfile, writeActive } from '../src/profiles.js'

const ours = { type: 'command', command: STATUSLINE_COMMAND }
const theirs = { type: 'command', command: '~/.claude/statusline.sh' }

describe('addStatusLine', () => {
  it('adds the status line and keeps other settings', () => {
    const r = addStatusLine({ env: { A: '1' } })
    expect(r.result).toBe('installed')
    expect(r.settings).toEqual({ env: { A: '1' }, statusLine: ours })
  })
  it('does nothing when ours is already there, whatever the flags', () => {
    const custom = { statusLine: { type: 'command', command: '/usr/local/bin/ccswitch prompt' } }
    expect(addStatusLine(custom).result).toBe('present')
    expect(addStatusLine(custom, true).settings).toBe(custom)
  })
  it('leaves a status line the user set up alone unless forced', () => {
    const r = addStatusLine({ statusLine: theirs })
    expect(r.result).toBe('other')
    expect(r.settings.statusLine).toEqual(theirs)
    expect(addStatusLine({ statusLine: theirs }, true).settings.statusLine).toEqual(ours)
  })
})

describe('removeStatusLine', () => {
  it('removes ours only', () => {
    expect(removeStatusLine({ a: 1, statusLine: ours })).toEqual({ settings: { a: 1 }, result: 'removed' })
    expect(removeStatusLine({ statusLine: theirs }).result).toBe('other')
    expect(removeStatusLine({}).result).toBe('absent')
  })
})

describe('profileAccount', () => {
  it('is null for non-login profiles', () => {
    expect(profileAccount({ name: 'k', type: 'api-key', env: {}, oauthAccount: { emailAddress: 'a@b.co' } })).toBeNull()
  })
  it('prefers the account signed in inside an isolated config dir', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccs-iso-'))
    const prof = { name: 'w', type: 'login' as const, env: {}, configDir: dir, oauthAccount: { emailAddress: 'old@b.co' } }
    expect(profileAccount(prof)).toEqual({ emailAddress: 'old@b.co' })
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'new@b.co' } }))
    expect(profileAccount(prof)).toEqual({ emailAddress: 'new@b.co' })
  })
})

describe('cli', () => {
  let home: string
  let out: string[]
  let origWrite: any
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'ccs-home-'))
    process.env.HOME = home
    process.env.USERPROFILE = home
    delete process.env.CLAUDE_CONFIG_DIR
    delete process.env.CCSWITCH_PROFILE
    out = []
    origWrite = process.stdout.write
    process.stdout.write = ((s: string) => { out.push(String(s)); return true }) as any
  })
  afterEach(() => { process.stdout.write = origWrite })
  const read = (f: string) => JSON.parse(readFileSync(f, 'utf8'))

  it('prompt --account appends the email of a login profile', async () => {
    const p = paths(process.env, 'linux')
    saveProfile({ name: 'work', type: 'login', env: {}, oauthAccount: { emailAddress: 'a@b.co', organizationName: 'Acme' } }, p)
    saveProfile({ name: 'key', type: 'api-key', env: {} }, p)
    writeActive({ name: 'work', managedKeys: [] }, p)
    await runCli(['prompt', '--account'], { platform: 'linux' })
    expect(out.join('')).toBe('work (a@b.co)')
    out.length = 0
    await runCli(['prompt'], { platform: 'linux' })
    expect(out.join('')).toBe('work')
    out.length = 0
    await runCli(['prompt', '--account'], { platform: 'linux', env: { ...process.env, CCSWITCH_PROFILE: 'key' } })
    expect(out.join('')).toBe('key')
  })

  it('statusline installs into the main config and every isolated profile, then removes', async () => {
    const p = paths(process.env, 'linux')
    const iso = join(p.homesDir, 'work')
    const busy = join(p.homesDir, 'busy')
    mkdirSync(iso, { recursive: true })
    mkdirSync(busy, { recursive: true })
    writeFileSync(join(busy, 'settings.json'), JSON.stringify({ statusLine: theirs }))
    saveProfile({ name: 'work', type: 'login', env: {}, configDir: iso }, p)
    saveProfile({ name: 'busy', type: 'login', env: {}, configDir: busy }, p)

    expect(await runCli(['statusline'], { platform: 'linux' })).toBe(0)
    expect(read(p.settingsFile).statusLine).toEqual(ours)
    expect(read(join(iso, 'settings.json')).statusLine).toEqual(ours)
    expect(read(join(busy, 'settings.json')).statusLine).toEqual(theirs)
    expect(out.join('')).toContain('--force')

    await runCli(['statusline', '--force'], { platform: 'linux' })
    expect(read(join(busy, 'settings.json')).statusLine).toEqual(ours)

    await runCli(['statusline', '--remove'], { platform: 'linux' })
    expect(read(p.settingsFile).statusLine).toBeUndefined()
    expect(read(join(iso, 'settings.json')).statusLine).toBeUndefined()
    expect(existsSync(p.settingsFile)).toBe(true)
  })
})
