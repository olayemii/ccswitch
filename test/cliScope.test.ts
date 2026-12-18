import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCli } from '../src/cli.js'
import { paths, type Paths } from '../src/platform.js'
import { saveProfile, readActive, writeActive } from '../src/profiles.js'

let home: string
let hook: string
let p: Paths
let out: string[]
let err: string[]
let origOut: any
let origErr: any

const bedrock = { name: 'b', type: 'bedrock' as const, env: { CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'p', AWS_REGION: 'r' } }

function env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { HOME: home, USERPROFILE: home, PATH: process.env.PATH, ...extra }
}
const run = (argv: string[], e: NodeJS.ProcessEnv) => runCli(argv, { platform: 'linux', env: e, interactive: false })

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ccs-scope-'))
  hook = join(home, 'hook')
  writeFileSync(hook, '')
  p = paths(env(), 'linux')
  out = []; err = []
  origOut = process.stdout.write; origErr = process.stderr.write
  process.stdout.write = ((s: string) => { out.push(String(s)); return true }) as any
  process.stderr.write = ((s: string) => { err.push(String(s)); return true }) as any
})
afterEach(() => {
  process.stdout.write = origOut
  process.stderr.write = origErr
})

describe('per-terminal switch (--local / ccuse)', () => {
  it('writes the switch script to the shell hook and leaves the machine-wide profile alone', async () => {
    saveProfile(bedrock, p)
    expect(await run(['b', '--local'], env({ CCSWITCH_SHELL_HOOK: hook }))).toBe(0)
    const script = readFileSync(hook, 'utf8')
    expect(script).toContain('unset CLAUDE_CONFIG_DIR')
    expect(script).toContain("export AWS_PROFILE='p'")
    expect(script).toContain("export CCSWITCH_PROFILE='b'")
    expect(readActive(p)).toBeNull()
    expect(out.join('')).toMatch(/this terminal/i)
  })

  it('uses fish syntax when the fish wrapper asks for it', async () => {
    saveProfile(bedrock, p)
    await run(['b', '--local'], env({ CCSWITCH_SHELL_HOOK: hook, CCSWITCH_SHELL_SYNTAX: 'fish' }))
    const script = readFileSync(hook, 'utf8')
    expect(script).toContain("set -gx AWS_PROFILE 'p'")
    expect(script).not.toMatch(/^export /m)
  })

  it('without shell integration, fails and says how to set it up', async () => {
    saveProfile(bedrock, p)
    expect(await run(['b', '--local'], env())).toBe(1)
    expect(err.join('')).toContain('ccswitch setup')
  })

  it('--local --unset returns the terminal to the machine-wide profile', async () => {
    expect(await run(['--local', '--unset'], env({ CCSWITCH_SHELL_HOOK: hook, CCSWITCH_PROFILE: 'b' }))).toBe(0)
    expect(readFileSync(hook, 'utf8')).toContain('unset CCSWITCH_PROFILE')
  })

  it('warns when the isolated login profile has never been signed in', async () => {
    const dir = join(p.homesDir, 'work')
    mkdirSync(dir, { recursive: true })
    saveProfile({ name: 'work', type: 'login', env: {}, configDir: dir }, p)
    expect(await run(['work', '--local'], env({ CCSWITCH_SHELL_HOOK: hook }))).toBe(0)
    expect(err.join('')).toMatch(/not signed in/i)
    expect(err.join('')).toContain('claude /login')
    expect(readFileSync(hook, 'utf8')).toContain(`export CLAUDE_CONFIG_DIR='${dir}'`)
  })

  it('does not warn once the isolated config is signed in', async () => {
    const dir = join(p.homesDir, 'work')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'a@b' } }))
    saveProfile({ name: 'work', type: 'login', env: {}, configDir: dir }, p)
    await run(['work', '--local'], env({ CCSWITCH_SHELL_HOOK: hook }))
    expect(err.join('')).not.toMatch(/not signed in/i)
  })
})

describe('machine-wide switch', () => {
  it('says it affects every terminal and points at the per-terminal alternative', async () => {
    saveProfile(bedrock, p)
    expect(await run(['b', '--no-check'], env())).toBe(0)
    expect(readActive(p)?.name).toBe('b')
    expect(out.join('')).toMatch(/every terminal/i)
    expect(out.join('')).toContain('ccuse b')
  })

  it('drops this terminal\'s own override so "everywhere" includes it', async () => {
    saveProfile(bedrock, p)
    saveProfile({ ...bedrock, name: 'other' }, p)
    await run(['b', '--no-check'], env({ CCSWITCH_SHELL_HOOK: hook, CCSWITCH_PROFILE: 'other' }))
    expect(readFileSync(hook, 'utf8')).toContain('unset CCSWITCH_PROFILE')
  })

  it('leaves the hook empty when the terminal has no override', async () => {
    saveProfile(bedrock, p)
    await run(['b', '--no-check'], env({ CCSWITCH_SHELL_HOOK: hook }))
    expect(readFileSync(hook, 'utf8')).toBe('')
  })
})

describe('current / prompt / list show scope', () => {
  beforeEach(() => {
    saveProfile({ ...bedrock, name: 'a' }, p)
    saveProfile(bedrock, p)
    writeActive({ name: 'a', managedKeys: [] }, p)
  })

  it('current prints the profile this terminal is actually on, and notes the machine default', async () => {
    await run(['current'], env({ CCSWITCH_PROFILE: 'b' }))
    expect(out.join('')).toBe('b\n')
    expect(err.join('')).toMatch(/this terminal only/i)
    expect(err.join('')).toContain('a')
  })

  it('current prints just the machine-wide profile when there is no override', async () => {
    await run(['current'], env())
    expect(out.join('')).toBe('a\n')
    expect(err.join('')).toBe('')
  })

  it('prompt prints the effective profile with no newline, and nothing when unset', async () => {
    await run(['prompt'], env({ CCSWITCH_PROFILE: 'b' }))
    expect(out.join('')).toBe('b')
    out.length = 0
    await run(['prompt'], env())
    expect(out.join('')).toBe('a')
  })

  it('list badges this terminal\'s profile and isolated profiles that need a sign-in', async () => {
    const dir = join(p.homesDir, 'work')
    mkdirSync(dir, { recursive: true })
    saveProfile({ name: 'work', type: 'login', env: {}, configDir: dir }, p)
    await run(['list'], env({ CCSWITCH_PROFILE: 'b' }))
    const text = out.join('')
    expect(text).toMatch(/^\* a \(bedrock\)/m)
    expect(text).toMatch(/b \(bedrock\).*\[this terminal\]/)
    expect(text).toMatch(/work \(login\).*\[isolated, not signed in\]/)
  })
})

describe('setup', () => {
  it('installs the hook into the rc file on its own line, once', async () => {
    writeFileSync(join(home, '.zshrc'), 'export K="v"')
    expect(await run(['setup'], env({ SHELL: '/bin/zsh' }))).toBe(0)
    const rc = readFileSync(join(home, '.zshrc'), 'utf8')
    expect(rc).toContain('export K="v"\n')
    expect(rc).toContain('eval "$(command ccswitch shellinit zsh)"\n')
    expect(await run(['setup'], env({ SHELL: '/bin/zsh' }))).toBe(0)
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe(rc)
    expect(out.join('')).toMatch(/already/i)
  })

  it('creates the fish conf.d file', async () => {
    expect(await run(['setup', 'fish'], env())).toBe(0)
    const f = join(home, '.config', 'fish', 'conf.d', 'ccswitch.fish')
    expect(existsSync(f)).toBe(true)
    expect(readFileSync(f, 'utf8')).toContain('ccswitch shellinit fish | source')
  })

  it('errors when the shell cannot be detected', async () => {
    expect(await run(['setup'], env({ SHELL: '/bin/tcsh' }))).toBe(1)
    expect(err.join('')).toMatch(/bash|zsh|fish/)
  })

  it('sets up the running shell when $SHELL names a different one', async () => {
    const code = await runCli(['setup'], { platform: 'linux', env: env({ SHELL: '/bin/zsh' }), interactive: false, parentShell: '-/opt/homebrew/bin/fish' })
    expect(code).toBe(0)
    expect(existsSync(join(home, '.config', 'fish', 'conf.d', 'ccswitch.fish'))).toBe(true)
    expect(existsSync(join(home, '.zshrc'))).toBe(false)
  })
})

describe('running shell differs from $SHELL', () => {
  it('a per-terminal switch from fish is not told the zsh integration is installed', async () => {
    saveProfile(bedrock, p)
    writeFileSync(join(home, '.zshrc'), 'eval "$(ccswitch shellinit)"\n')
    writeFileSync(join(p.ccswitchDir, 'setup-declined'), '')
    const seen: string[] = []
    const code = await runCli(['b', '--local'], {
      platform: 'linux', env: env({ SHELL: '/bin/zsh' }), interactive: true, parentShell: 'fish',
      confirm: async (m: string) => { seen.push(m); return true },
    })
    expect(code).toBe(1)
    expect(err.join('')).not.toMatch(/installed but not loaded/i)
    expect(seen.length).toBe(1)
    expect(readFileSync(join(home, '.config', 'fish', 'conf.d', 'ccswitch.fish'), 'utf8')).toContain('ccswitch shellinit fish | source')
  })
})

describe('doctor and shell integration', () => {
  it('warns when the shell integration is not loaded', async () => {
    await run(['doctor'], env())
    expect(out.join('')).toMatch(/shell integration is not loaded/i)
    expect(out.join('')).toContain('ccswitch setup')
  })
  it('is quiet about it when loaded', async () => {
    await run(['doctor'], env({ CCSWITCH_SHELL_HOOK: hook }))
    expect(out.join('')).not.toMatch(/shell integration is not loaded/i)
  })
})

describe('isolate', () => {
  it('does not launch a login when not interactive, and says how to sign in', async () => {
    saveProfile({ name: 'work', type: 'login', env: {} }, p)
    expect(await run(['isolate', 'work'], env())).toBe(0)
    expect(out.join('')).toContain('ccswitch isolate work')
    expect(out.join('')).toMatch(/private/i)
  })
})

describe('first-run setup offer', () => {
  const zsh = () => env({ SHELL: '/bin/zsh' })
  const ask = (answer: boolean, seen: string[] = []) => async (m: string) => { seen.push(m); return answer }

  it('offers to install the shell integration on the first interactive run, and installs on yes', async () => {
    const seen: string[] = []
    await runCli(['list'], { platform: 'linux', env: zsh(), interactive: true, confirm: ask(true, seen) })
    expect(seen.join('')).toMatch(/shell integration/i)
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toContain('ccswitch shellinit zsh')
    expect(out.join('')).toMatch(/new terminal/i)
  })

  it('remembers a no and does not ask again', async () => {
    const seen: string[] = []
    await runCli(['list'], { platform: 'linux', env: zsh(), interactive: true, confirm: ask(false, seen) })
    await runCli(['list'], { platform: 'linux', env: zsh(), interactive: true, confirm: ask(true, seen) })
    expect(seen.length).toBe(1)
    expect(existsSync(join(home, '.zshrc'))).toBe(false)
    expect(out.join('')).toContain('ccswitch setup')
  })

  it('does not ask when the hook is already in the rc file, already loaded, or the run is not interactive', async () => {
    const seen: string[] = []
    await runCli(['list'], { platform: 'linux', env: zsh(), interactive: false, confirm: ask(true, seen) })
    await runCli(['list'], { platform: 'linux', env: { ...zsh(), CCSWITCH_SHELL_HOOK: hook }, interactive: true, confirm: ask(true, seen) })
    writeFileSync(join(home, '.zshrc'), 'eval "$(ccswitch shellinit)"\n')
    await runCli(['list'], { platform: 'linux', env: zsh(), interactive: true, confirm: ask(true, seen) })
    expect(seen.length).toBe(0)
  })

  it('never interrupts machine-readable commands', async () => {
    const seen: string[] = []
    for (const cmd of [['current'], ['prompt'], ['shellinit'], ['env', '--unset']]) {
      await runCli(cmd, { platform: 'linux', env: zsh(), interactive: true, confirm: ask(true, seen) })
    }
    expect(seen.length).toBe(0)
  })

  it('choosing a per-terminal switch without the integration offers to install it', async () => {
    saveProfile(bedrock, p)
    writeFileSync(join(p.ccswitchDir, 'setup-declined'), '')
    const seen: string[] = []
    const code = await runCli(['b', '--local'], { platform: 'linux', env: zsh(), interactive: true, confirm: ask(true, seen) })
    expect(code).toBe(1)
    expect(seen.length).toBe(1)
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toContain('ccswitch shellinit zsh')
    expect(err.join('')).toMatch(/new terminal/i)
  })
})
