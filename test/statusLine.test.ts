import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { addStatusLine, removeStatusLine, STATUSLINE_COMMAND, STATUSLINE_PREFIX } from '../src/statusLine.js'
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
  it('puts the profile in front of a status line the user already has', () => {
    const r = addStatusLine({ statusLine: { ...theirs, padding: 0 } })
    expect(r.result).toBe('combined')
    expect(r.settings.statusLine).toEqual({ type: 'command', padding: 0, command: STATUSLINE_PREFIX + theirs.command })
    expect(addStatusLine(r.settings).result).toBe('present')
  })
  it('replaces it instead when forced', () => {
    expect(addStatusLine({ statusLine: theirs }, true)).toEqual({ settings: { statusLine: ours }, result: 'installed' })
  })
  it('leaves a status line it cannot extend alone', () => {
    const odd = { statusLine: { type: 'something-else' } }
    expect(addStatusLine(odd)).toEqual({ settings: odd, result: 'other' })
  })
})

describe('removeStatusLine', () => {
  it('removes ours', () => {
    expect(removeStatusLine({ a: 1, statusLine: ours })).toEqual({ settings: { a: 1 }, result: 'removed' })
    expect(removeStatusLine({}).result).toBe('absent')
  })
  it('gives back the original status line after combining', () => {
    const original = { statusLine: { ...theirs, padding: 0 } }
    const r = removeStatusLine(addStatusLine(original).settings)
    expect(r).toEqual({ settings: original, result: 'restored' })
  })
  it('never deletes a status line script of the user that merely calls ccswitch prompt', () => {
    const own = { statusLine: { type: 'command', command: 'echo "$(ccswitch prompt) | $(date)"' } }
    expect(removeStatusLine(own)).toEqual({ settings: own, result: 'other' })
    expect(removeStatusLine({ statusLine: theirs }).result).toBe('other')
  })
})

describe('combined status line command', () => {
  const sh = (command: string, path: string) =>
    spawnSync('sh', ['-c', command], { input: '{"x":1}', env: { PATH: path }, encoding: 'utf8' }).stdout
  const fakeBin = (output: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'ccs-bin-'))
    writeFileSync(join(dir, 'ccswitch'), `#!/bin/sh\nprintf '%s' '${output}'\n`, { mode: 0o755 })
    return `${dir}:/usr/bin:/bin`
  }
  const combined = STATUSLINE_PREFIX + 'input=$(cat); printf "got %s" "$input"'

  it('prints the profile, then the original output, which still receives stdin', () => {
    expect(sh(combined, fakeBin('work (a@b.co)'))).toBe('work (a@b.co) | got {"x":1}')
  })
  it('prints only the original output when no profile is active or ccswitch is missing', () => {
    expect(sh(combined, fakeBin(''))).toBe('got {"x":1}')
    expect(sh(combined, '/usr/bin:/bin')).toBe('got {"x":1}')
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
    expect(read(join(busy, 'settings.json')).statusLine.command).toBe(STATUSLINE_PREFIX + theirs.command)
    expect(out.join('')).toContain("profile 'busy': added the profile in front of your existing status line")

    await runCli(['statusline', '--remove'], { platform: 'linux' })
    expect(read(p.settingsFile).statusLine).toBeUndefined()
    expect(read(join(iso, 'settings.json')).statusLine).toBeUndefined()
    expect(read(join(busy, 'settings.json')).statusLine).toEqual(theirs)

    await runCli(['statusline', '--force'], { platform: 'linux' })
    expect(read(join(busy, 'settings.json')).statusLine).toEqual(ours)
    expect(existsSync(p.settingsFile)).toBe(true)
  })
})
