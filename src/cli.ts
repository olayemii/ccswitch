import { Command } from 'commander'
import path from 'node:path'
import { getPlatform, paths } from './platform.js'
import { listProfiles, loadProfile, readActive, removeProfile, profileExists, writeActive, assertValidProfileName } from './profiles.js'
import { getSecret, deleteSecret } from './secretStore.js'
import { buildEnvExport, buildEnvUnset, buildShellSwitch, buildShellUnset, type ShellSyntax } from './envexport.js'
import { shellInitScript, addHookLine, rcFileFor, detectShell, parentProcessName, type Shell } from './shellHook.js'
import { detectShellProfile, isolatedSignedIn, pickerOptions, profileAccount, accountEmail } from './scope.js'
import { addStatusLine, removeStatusLine, STATUSLINE_COMMAND } from './statusLine.js'
import { loadSettings, saveSettings, CUSTOM_MODEL_KEYS } from './settings.js'
import { writeLiveCredential, neutralizeLiveCredential, readLiveCredential, readAuthStatus } from './credentials.js'
import { buildApiKeyHelperCommand, captureOAuthToken } from './helpers.js'
import { globalSwitch } from './switch.js'
import { rmSync, existsSync, mkdirSync, cpSync, renameSync, readFileSync, writeFileSync } from 'node:fs'
import * as clack from '@clack/prompts'
import { setSecret } from './secretStore.js'
import { saveProfile } from './profiles.js'
import { isAuthType, type Profile, type Platform } from './types.js'
import { hashCredential, findDuplicateLoginName } from './fingerprint.js'
import { runInteractive, run } from './exec.js'
import { captureLogin } from './loginCapture.js'
import { isolateLoginProfile } from './isolate.js'
import { readOAuthAccount, writeOAuthAccount } from './oauthAccount.js'
import { tokenStaleWarning } from './tokenAge.js'
import { diagnose, describeActive, type DoctorSnapshot, type ProfileState } from './doctor.js'
import { deriveBedrockKeyExpiry, describeBedrockExpiry, bedrockExpiredMessage, bedrockExpiringWarning, bedrockLivenessWarning } from './bedrockExpiry.js'
import { probeAnthropicKey } from './anthropicLiveness.js'
import { createRequire } from 'node:module'

// Read the version from package.json rather than hardcoding it — a literal here
// silently desynced from the package at the 0.2.0 release, so `--version`
// reported 0.1.0. '../package.json' resolves correctly from both src/cli.ts in
// development and dist/bin.js in the published package, where package.json sits
// one level up from the bundle.
export const VERSION: string = createRequire(import.meta.url)('../package.json').version

function nowIso(): string {
  // Injected-free deterministic-ish timestamp; Date is allowed at runtime (not in workflow scripts).
  return new Date().toISOString().replace(/[:.]/g, '-')
}

// Pick only the known model-routing overrides out of an env-like object.
export function pickModelOverrides(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const key of CUSTOM_MODEL_KEYS) {
    const v = env[key]
    if (typeof v === 'string' && v !== '') out[key] = v
  }
  return out
}

// Parse a "KEY=value,KEY=value" string of model overrides. Rejects any key that
// isn't a recognized model-routing var so a typo can't inject arbitrary settings.
export function parseModelOverrides(input: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const pair of input.split(',')) {
    const t = pair.trim()
    if (!t) continue
    const eq = t.indexOf('=')
    if (eq === -1) throw new Error(`Bad model override '${t}'. Use KEY=value.`)
    const key = t.slice(0, eq).trim()
    const value = t.slice(eq + 1).trim()
    if (!(CUSTOM_MODEL_KEYS as readonly string[]).includes(key)) {
      throw new Error(`Unknown model key '${key}'. Allowed: ${CUSTOM_MODEL_KEYS.join(', ')}.`)
    }
    if (value) out[key] = value
  }
  return out
}

export async function runCli(
  argv: string[],
  opts: { platform?: Platform; env?: NodeJS.ProcessEnv; interactive?: boolean; confirm?: (message: string) => Promise<boolean>; parentShell?: string | null } = {},
): Promise<number> {
  const program = new Command()
  // Positional options: `ccswitch env --unset` must reach the env subcommand,
  // not the top-level `--unset` (used with --local).
  program.name('ccswitch').version(VERSION).exitOverride().enablePositionalOptions()
  const plat = opts.platform ?? getPlatform()
  const env = opts.env ?? process.env
  const p = paths(env, plat)
  // Prompts are only offered on a real terminal; scripts and tests get the
  // non-interactive behaviour (warn and carry on) instead of hanging.
  const interactive = opts.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY)

  // Set by the ccswitch shell function (see shellHook.ts). Anything written to
  // this file is sourced by the calling shell once we exit — the only way a
  // child process can change its parent terminal's environment.
  const hookFile = env.CCSWITCH_SHELL_HOOK || null
  const syntax: ShellSyntax = env.CCSWITCH_SHELL_SYNTAX === 'fish' ? 'fish' : 'posix'
  const writeHook = (script: string) => {
    if (hookFile) writeFileSync(hookFile, script + '\n', { encoding: 'utf8', mode: 0o600 })
  }
  const confirm = opts.confirm ?? (async (message: string) => (await clack.confirm({ message, initialValue: true })) === true)

  // Install the shell integration into the user's shell profile. Returns what
  // happened so callers can word their own follow-up.
  let cachedShell: Shell | null | undefined
  const currentShell = (): Shell | null => {
    if (cachedShell === undefined) {
      cachedShell = detectShell(env, opts.parentShell !== undefined ? opts.parentShell : parentProcessName(plat))
    }
    return cachedShell
  }
  const installIntegration = (shellArg?: string): { status: 'installed' | 'present'; file: string } => {
    const shell = (shellArg ?? currentShell()) as Shell | null
    if (shell !== 'bash' && shell !== 'zsh' && shell !== 'fish') {
      throw new Error(`Could not tell which shell to set up${shellArg ? ` ('${shellArg}')` : ''}. Run: ccswitch setup bash | zsh | fish`)
    }
    const file = rcFileFor(shell, env, plat)
    const before = existsSync(file) ? readFileSync(file, 'utf8') : ''
    const after = addHookLine(before, shell)
    if (after === null) return { status: 'present', file }
    mkdirSync(path.dirname(file), { recursive: true })
    if (before !== '') writeFileSync(`${file}.ccswitch-backup`, before, 'utf8')
    writeFileSync(file, after, 'utf8')
    return { status: 'installed', file }
  }
  const integrationInRc = (): boolean => {
    const shell = currentShell()
    if (!shell) return false
    const file = rcFileFor(shell, env, plat)
    return existsSync(file) && addHookLine(readFileSync(file, 'utf8'), shell) === null
  }
  const declinedFile = path.join(p.ccswitchDir, 'setup-declined')

  // First interactive run without the integration: offer to install it. It is
  // never installed silently (it edits the user's shell profile), and a "no"
  // is remembered so this asks once, not every run.
  const offerSetupOnce = async (): Promise<void> => {
    if (!interactive || hookFile || !currentShell() || existsSync(declinedFile) || integrationInRc()) return
    const yes = await confirm('Set up the ccswitch shell integration now? It lets you switch a single terminal (ccuse) and adds one line to your shell profile.')
    if (yes) {
      const r = installIntegration()
      process.stdout.write(`Added to ${r.file}. Open a new terminal to start using ccuse.\n\n`)
    } else {
      mkdirSync(p.ccswitchDir, { recursive: true })
      writeFileSync(declinedFile, '', 'utf8')
      process.stdout.write('Skipped. You can do it any time with: ccswitch setup\n\n')
    }
  }
  // Commands whose output is consumed by a shell or a script must never prompt.
  const NO_PROMPT_COMMANDS = new Set(['current', 'prompt', 'statusline', 'shellinit', 'setup', 'env', 'help'])
  program.hook('preAction', async (_this, actionCommand) => {
    if (!NO_PROMPT_COMMANDS.has(actionCommand.name())) await offerSetupOnce()
  })

  const NO_HOOK_HELP =
    'Switching a single terminal needs the ccswitch shell integration, which is not loaded here.\n' +
    'Install it once with: ccswitch setup   (then open a new terminal)'

  const PRIVATE_WINDOW_TIP =
    'Tip: the sign-in page opens in your default browser and signs every claude.ai tab there into this account. ' +
    'To avoid that, copy the sign-in URL (press c) and open it in a private window or another browser profile.'

  // Sign in to an isolated profile's own config dir, leaving the main login untouched.
  const loginIsolated = async (configDir: string): Promise<boolean> => {
    process.stdout.write(PRIVATE_WINDOW_TIP + '\n')
    const { code } = await runInteractive('claude', ['auth', 'login'], { env: { ...env, CLAUDE_CONFIG_DIR: configDir } })
    return code === 0 && isolatedSignedIn(configDir)
  }

  // Move only the calling terminal onto a profile.
  const localSwitch = async (profile: Profile): Promise<void> => {
    if (!hookFile) {
      // Asked for explicitly, so offer even if the first-run offer was declined.
      if (interactive && currentShell() && !integrationInRc()) {
        if (await confirm('Switching one terminal needs the ccswitch shell integration. Set it up now?')) {
          const r = installIntegration()
          throw new Error(`Added the shell integration to ${r.file}. Open a new terminal, then run: ccuse ${profile.name}`)
        }
      } else if (integrationInRc()) {
        throw new Error(`The shell integration is installed but not loaded in this terminal. Open a new terminal, then run: ccuse ${profile.name}`)
      }
      throw new Error(`${NO_HOOK_HELP}\nOne-off alternative: eval "$(ccswitch env ${profile.name})"`)
    }
    const expiredMsg = bedrockExpiredMessage(profile, new Date())
    if (expiredMsg) throw new Error(expiredMsg)
    const expiringMsg = bedrockExpiringWarning(profile, new Date())
    if (expiringMsg) process.stderr.write(`Warning: ${expiringMsg}\n`)
    const secret = await getSecret(profile.name, plat, p, { slot: profile.type === 'login' ? 'token' : 'secret' })
    const stale = tokenStaleWarning(profile, new Date())
    if (stale) process.stderr.write(`Warning: ${stale}\n`)
    const script = buildShellSwitch(profile, secret, syntax)

    // An isolated login profile without a captured token relies on the login
    // stored in its own config dir. If nobody has signed in there yet, the
    // terminal would silently end up logged out.
    const usesIsolatedLogin = profile.type === 'login' && profile.configDir && !(profile.hasToken && secret)
    if (usesIsolatedLogin && !isolatedSignedIn(profile.configDir!)) {
      let signedIn = false
      if (interactive) {
        const go = await clack.confirm({ message: `'${profile.name}' is not signed in yet in its own config. Sign in now?`, initialValue: true })
        if (go === true) signedIn = await loginIsolated(profile.configDir!)
      }
      if (!signedIn) {
        process.stderr.write(
          `Warning: profile '${profile.name}' is not signed in yet in its isolated config. ` +
          `Run 'claude /login' in this terminal after switching (or: ccswitch isolate ${profile.name}).\n`,
        )
      }
    }
    writeHook(script)
    process.stdout.write(`This terminal is now on '${profile.name}'. Other terminals are unchanged.\n`)
  }

  const tokenCaptureDeps = {
    runInteractive: (cmd: string, args: string[]) => runInteractive(cmd, args),
    promptToken: async () => {
      const pasted = await clack.password({ message: 'Paste the token that claude setup-token printed above' })
      return clack.isCancel(pasted) ? null : (pasted as string)
    },
  }

  program
    .command('list')
    .description('show profiles and mark the active one')
    .action(() => {
      const active = readActive(p)?.name
      const profiles = listProfiles(p)
      if (profiles.length === 0) { process.stdout.write('No profiles. Add one with: ccswitch add\n'); return }
      const shellProfile = detectShellProfile(env, profiles)
      const now = new Date()
      for (const prof of profiles) {
        const mark = prof.name === active ? '* ' : '  '
        const stale = tokenStaleWarning(prof, now) ? '  [stale token]' : ''
        const exp = describeBedrockExpiry(prof, now)
        const expBadge = exp ? `  [expires ${exp}]` : ''
        const here = prof.name === shellProfile ? '  [this terminal]' : ''
        const iso = !prof.configDir ? ''
          : prof.type === 'login' && !prof.hasToken && !isolatedSignedIn(prof.configDir) ? '  [isolated, not signed in]'
          : '  [isolated]'
        process.stdout.write(`${mark}${prof.name} (${prof.type})${here}${iso}${stale}${expBadge}\n`)
      }
      if (shellProfile && shellProfile !== active) {
        process.stderr.write(`* = every terminal (machine-wide)   [this terminal] = this terminal only\n`)
      }
      for (const prof of profiles) {
        const w = tokenStaleWarning(prof, now)
        if (w) process.stderr.write(`Warning: ${w}\n`)
      }
    })

  program
    .command('current')
    .description('print the profile this terminal is on')
    .action(() => {
      const active = readActive(p)?.name
      const here = detectShellProfile(env, listProfiles(p))
      process.stdout.write((here ?? active ?? '(none)') + '\n')
      if (here && here !== active) {
        process.stderr.write(`(this terminal only; every other terminal is on: ${active ?? '(none)'})\n`)
      }
    })

  program
    .command('prompt')
    .description('print the profile this terminal is on, bare, for a shell prompt or status line')
    .option('--account', 'also print the signed-in account of a login profile: name (email)')
    .action((o: { account?: boolean }) => {
      const profiles = listProfiles(p)
      const name = detectShellProfile(env, profiles) ?? readActive(p)?.name ?? ''
      const prof = o.account ? profiles.find((x) => x.name === name) : undefined
      const email = prof ? accountEmail(profileAccount(prof)) : null
      process.stdout.write(email ? `${name} (${email})` : name)
    })

  program
    .command('statusline')
    .description('show the active profile and account in the Claude Code status line')
    .option('--remove', 'take the ccswitch status line out again')
    .option('--force', 'replace a status line you already have instead of adding to it')
    .action((o: { remove?: boolean; force?: boolean }) => {
      // Isolated profiles have their own settings.json, so each one needs it too.
      const targets = [
        { label: 'main config', file: p.settingsFile },
        ...listProfiles(p).filter((x) => x.configDir).map((x) => ({ label: `profile '${x.name}'`, file: path.join(x.configDir!, 'settings.json') })),
      ]
      let added = false
      for (const t of targets) {
        let settings: any
        try {
          settings = loadSettings(t.file)
        } catch {
          process.stderr.write(`Warning: ${t.file} is not valid JSON; left it alone.\n`)
          continue
        }
        const r = o.remove ? removeStatusLine(settings) : addStatusLine(settings, o.force)
        const changed = r.result === 'installed' || r.result === 'combined' || r.result === 'removed' || r.result === 'restored'
        if (changed) saveSettings(t.file, r.settings, nowIso())
        if (changed && !o.remove) added = true
        const what = {
          installed: 'status line added',
          combined: 'added the profile in front of your existing status line',
          present: 'already shows the profile',
          other: o.remove ? 'has a status line ccswitch did not add; left it alone' : 'has a status line ccswitch cannot extend; left it alone',
          removed: 'status line removed',
          restored: 'profile removed; your own status line is back as it was',
          absent: 'no status line',
        }[r.result]
        process.stdout.write(`${t.label}: ${what}\n`)
      }
      if (added) process.stdout.write('New Claude Code sessions show the active profile at the bottom. Undo with: ccswitch statusline --remove\n')
    })

  program
    .command('setup [shell]')
    .description('install the shell integration (ccswitch/ccuse functions) into your shell profile')
    .action((shellArg: string | undefined) => {
      const r = installIntegration(shellArg)
      if (r.status === 'present') {
        process.stdout.write(`Shell integration is already in ${r.file}. Open a new terminal if ccuse is not available yet.\n`)
        return
      }
      if (existsSync(declinedFile)) rmSync(declinedFile)
      process.stdout.write(
        `Added the ccswitch shell integration to ${r.file}` + (existsSync(`${r.file}.ccswitch-backup`) ? ` (previous copy: ${r.file}.ccswitch-backup)` : '') + '.\n' +
        `Open a new terminal, or run: source ${r.file}\n`,
      )
    })

  program
    .command('help')
    .description('overview of auth types and common commands')
    .action(() => {
      process.stdout.write(
        [
          'ccswitch — switch Claude Code auth profiles globally or per-shell.',
          '',
          'Auth types:',
          '  login        Subscription OAuth. Global: restores the login credential.',
          '               Per-shell: needs a captured token (ccswitch token <name>).',
          '  api-key      Anthropic API key. Global: apiKeyHelper reads it from the',
          '               keychain at runtime. Per-shell: exports ANTHROPIC_API_KEY.',
          '  bedrock      Bedrock via AWS credentials (SigV4). Sets CLAUDE_CODE_USE_BEDROCK,',
          '               AWS_PROFILE, AWS_REGION. No secret stored.',
          '  bedrock-key  Bedrock via API key (bearer token). Sets CLAUDE_CODE_USE_BEDROCK',
          '               and AWS_BEARER_TOKEN_BEDROCK. Global switch writes the token into',
          '               settings.json in PLAINTEXT (cleared when you switch away).',
          '               Short-term keys expire; ccswitch tracks expiry and blocks switching',
          '               to an expired one. Refresh with: ccswitch refresh <name>.',
          '  custom       Anthropic-compatible endpoint (DeepSeek, Moonshot, OpenRouter, vLLM).',
          '               Sets ANTHROPIC_BASE_URL + ANTHROPIC_AUTH_TOKEN (from the keychain) and',
          '               optional model overrides. Cleared when you switch away.',
          '',
          'Common commands:',
          '  ccswitch add               guided setup (login / api-key / bedrock / bedrock-key / custom)',
          '  ccswitch save <name> --type <t>   snapshot current live state into a profile',
          '  ccswitch isolate <name>    per-shell OAuth login in its own config (login profiles)',
          '  ccswitch token <name>      capture a per-shell OAuth token (login profiles)',
          '  ccswitch refresh <name>    replace a bedrock-key token in place (re-derives expiry)',
          '  ccswitch                   pick a profile, then: this terminal only, or everywhere',
          '  ccswitch <name>            switch everywhere (restart desktop app / IDE)',
          '  ccuse <name>               switch this terminal only (ccswitch <name> --local)',
          '  ccuse --unset              put this terminal back on the machine-wide profile',
          '  ccswitch setup             install the shell integration ccuse needs',
          '  ccswitch env <name>        print exports for the current shell',
          '  ccswitch list | current    show profiles / the one this terminal is on',
          '  ccswitch prompt            bare profile name for a prompt or status line',
          '  ccswitch remove <name>     delete a profile, its secret and isolated dir',
          '  ccswitch shellinit [fish]  print the shell integration (what setup installs)',
        ].join('\n') + '\n',
      )
    })

  program
    .command('env [name]')
    .option('--unset', 'print unset statements')
    .description('print export statements for the current shell')
    .action(async (name: string | undefined, opts: { unset?: boolean }) => {
      if (opts.unset) { process.stdout.write(buildEnvUnset() + '\n'); return }
      if (!name) throw new Error('Usage: ccswitch env <name> | ccswitch env --unset')
      if (!profileExists(name, p)) throw new Error(`Unknown profile: ${name}. See: ccswitch list`)
      const profile = loadProfile(name, p)
      const expiredMsg = bedrockExpiredMessage(profile, new Date())
      if (expiredMsg) throw new Error(expiredMsg)
      const expiringMsg = bedrockExpiringWarning(profile, new Date())
      if (expiringMsg) process.stderr.write(`Warning: ${expiringMsg}\n`)
      const secret = await getSecret(name, plat, p, { slot: profile.type === 'login' ? 'token' : 'secret' })
      const stale = tokenStaleWarning(profile, new Date())
      if (stale) process.stderr.write(`Warning: ${stale}\n`)
      process.stdout.write(buildEnvExport(profile, secret) + '\n')
    })

  program
    .command('rename <from> <to>')
    .description('rename a profile, its secrets, isolated dir, and active pointer')
    .action(async (from: string, to: string) => {
      if (!profileExists(from, p)) throw new Error(`Unknown profile: ${from}. See: ccswitch list`)
      assertValidProfileName(to)
      if (profileExists(to, p)) throw new Error(`Profile '${to}' already exists.`)
      const profile = loadProfile(from, p)

      // Re-key secrets: copy each present slot to the new name, then delete the old.
      for (const slot of ['secret', 'token'] as const) {
        const value = await getSecret(from, plat, p, { slot })
        if (value !== null) {
          await setSecret(to, value, plat, p, { slot })
          await deleteSecret(from, plat, p, { slot })
        }
      }

      // Move the isolated config dir alongside the new name so it stays discoverable.
      let configDir = profile.configDir
      if (configDir && existsSync(configDir)) {
        const dest = path.join(p.homesDir, to)
        renameSync(configDir, dest)
        configDir = dest
      }

      saveProfile({ ...profile, name: to, configDir }, p)
      removeProfile(from, p)

      const active = readActive(p)
      if (active?.name === from) writeActive({ ...active, name: to }, p)

      process.stdout.write(`Renamed profile '${from}' to '${to}'.\n`)
    })

  program
    .command('remove <name>')
    .description('delete a profile, its secret and isolated dir')
    .action(async (name: string) => {
      if (!profileExists(name, p)) throw new Error(`Unknown profile: ${name}. See: ccswitch list`)
      const profile = loadProfile(name, p)
      await deleteSecret(name, plat, p)
      await deleteSecret(name, plat, p, { slot: 'token' })
      if (profile.configDir && existsSync(profile.configDir)) rmSync(profile.configDir, { recursive: true, force: true })
      removeProfile(name, p)
      process.stdout.write(`Removed profile '${name}'.\n`)
    })

  program
    .command('doctor')
    .description('check that live state matches the active-profile pointer')
    .action(async () => {
      const active = readActive(p)
      const activeName = active?.name
      const profiles = listProfiles(p)
      const profileStates: Record<string, ProfileState> = {}
      for (const prof of profiles) {
        const secretSlot = prof.type === 'bedrock' ? null : 'secret'
        const secret = secretSlot === null ? null : await getSecret(prof.name, plat, p)
        const isActiveKey = prof.name === activeName && (prof.type === 'api-key' || prof.type === 'bedrock-key' || prof.type === 'custom')
        profileStates[prof.name] = {
          hasSecret: secret !== null,
          hasToken: prof.type === 'login' ? (await getSecret(prof.name, plat, p, { slot: 'token' })) !== null : false,
          configDirExists: prof.configDir ? existsSync(prof.configDir) : false,
          ...(isActiveKey && secret !== null ? { secretPreview: secret } : {}),
        }
      }
      const snap: DoctorSnapshot = {
        profiles,
        active,
        settings: loadSettings(p.settingsFile),
        liveCredentialPresent: (await readLiveCredential(plat, p)) !== null,
        profileStates,
        now: new Date(),
        shellIntegration: hookFile !== null,
      }
      const findings = diagnose(snap)
      const icon = { ok: '✓', warn: '!', error: '✗' } as const
      for (const f of findings) process.stdout.write(`${icon[f.level]} ${f.message}\n`)

      process.stdout.write('\n')
      for (const line of describeActive(snap)) process.stdout.write(`${line}\n`)
      const here = detectShellProfile(env, profiles)
      if (here && here !== activeName) {
        process.stdout.write(`\nThis terminal only: ${here} (overrides the machine-wide profile above in this terminal)\n`)
      }

      const errors = findings.filter((f) => f.level === 'error').length
      const warnCount = findings.filter((f) => f.level === 'warn').length
      process.stdout.write(`\n${errors} error(s), ${warnCount} warning(s).\n`)
      if (errors > 0) throw new Error('doctor found problems')
    })

  program
    .command('shellinit [shell]')
    .description('print the shell integration: ccswitch and ccuse functions (bash/zsh by default, or: fish)')
    .action((shell: string | undefined) => {
      if (shell !== undefined && !['bash', 'zsh', 'sh', 'fish'].includes(shell)) {
        throw new Error(`Unsupported shell '${shell}'. Use: ccswitch shellinit [bash|zsh|fish]`)
      }
      process.stdout.write(shellInitScript(shell === 'fish' ? 'fish' : 'zsh'))
    })

  program
    .command('save <name>')
    .requiredOption('--type <type>', 'login | api-key | bedrock | bedrock-key | custom')
    .option('--force', 'overwrite existing profile')
    .description('snapshot current live state into a profile')
    .action(async (name: string, opts: { type: string; force?: boolean }) => {
      assertValidProfileName(name)
      if (!isAuthType(opts.type)) throw new Error(`Invalid --type '${opts.type}'`)
      if (profileExists(name, p) && !opts.force) throw new Error(`Profile '${name}' exists. Use --force.`)
      const profile: Profile = { name, type: opts.type, env: {} }
      if (opts.type === 'login') {
        const cred = await readLiveCredential(plat, p)
        if (!cred) throw new Error('No live login found. Run /login in Claude Code first.')
        const credHash = hashCredential(cred)
        const dup = findDuplicateLoginName(credHash, listProfiles(p), name)
        if (dup && !opts.force) {
          throw new Error(
            `This credential is identical to profile '${dup}' — you probably didn't log in as a different account. ` +
            `Log in as the intended account first, or re-run with --force.`,
          )
        }
        await setSecret(name, cred, plat, p)
        profile.credHash = credHash
        const account = readOAuthAccount(p)
        if (account != null) profile.oauthAccount = account
      } else if (opts.type === 'api-key') {
        const settings = loadSettings(p.settingsFile)
        const key = settings?.env?.ANTHROPIC_API_KEY
        if (!key) throw new Error('No ANTHROPIC_API_KEY in settings to snapshot.')
        await setSecret(name, key, plat, p)
      } else if (opts.type === 'bedrock-key') {
        const token = env.AWS_BEARER_TOKEN_BEDROCK
        if (!token) throw new Error('No AWS_BEARER_TOKEN_BEDROCK in environment to snapshot.')
        await setSecret(name, token, plat, p)
        profile.env = { CLAUDE_CODE_USE_BEDROCK: '1', ...(env.AWS_REGION ? { AWS_REGION: env.AWS_REGION } : {}) }
        const exp = deriveBedrockKeyExpiry(token)
        if (exp) profile.credExpiresAt = exp
      } else if (opts.type === 'custom') {
        const settings = loadSettings(p.settingsFile)
        const e = settings?.env ?? {}
        const baseUrl = e.ANTHROPIC_BASE_URL
        const token = e.ANTHROPIC_AUTH_TOKEN
        if (!baseUrl) throw new Error('No ANTHROPIC_BASE_URL in settings to snapshot.')
        if (!token) throw new Error('No ANTHROPIC_AUTH_TOKEN in settings to snapshot.')
        await setSecret(name, token, plat, p)
        profile.env = { ANTHROPIC_BASE_URL: baseUrl, ...pickModelOverrides(e) }
        // The token now lives in the secret store. Leaving the plaintext copy in
        // settings.json would outlive a later switch — `switch` only clears keys
        // it previously managed, and a hand-written token was never managed — so
        // the next profile would silently authenticate against this endpoint.
        delete settings.env.ANTHROPIC_AUTH_TOKEN
        saveSettings(p.settingsFile, settings, nowIso())
        process.stdout.write(
          `Moved ANTHROPIC_AUTH_TOKEN out of settings.json into the secret store.\n` +
          `Activate the profile to restore it: ccswitch ${name}\n`,
        )
      } else {
        const settings = loadSettings(p.settingsFile)
        profile.env = {
          CLAUDE_CODE_USE_BEDROCK: settings?.env?.CLAUDE_CODE_USE_BEDROCK ?? '1',
          AWS_PROFILE: settings?.env?.AWS_PROFILE ?? '',
          AWS_REGION: settings?.env?.AWS_REGION ?? '',
        }
      }
      saveProfile(profile, p)
      process.stdout.write(`Saved profile '${name}'.\n`)
    })

  program
    .command('isolate <name>')
    .description('give a login profile its own config dir so ccuse switches one shell with OAuth')
    .option('--no-login', 'do not offer to sign in right away')
    .action(async (name: string, iopts: { login: boolean }) => {
      if (!profileExists(name, p)) throw new Error(`Unknown profile: ${name}. See: ccswitch list`)
      const profile = loadProfile(name, p)
      if (profile.type !== 'login') throw new Error(`Profile '${name}' is not a login profile.`)
      const result = isolateLoginProfile(profile, p)
      saveProfile({ ...profile, configDir: result.configDir }, p)
      process.stdout.write(
        [
          `Isolated '${name}' in ${result.configDir}`,
          `Shared ${result.linked.length} items from ${p.claudeConfigDir} (settings, skills, plugins, CLAUDE.md, history); auth stays separate`,
        ].join('\n') + '\n',
      )
      if (isolatedSignedIn(result.configDir)) {
        process.stdout.write(`Already signed in there. Switch a terminal with: ccuse ${name}\n`)
        return
      }
      if (interactive && iopts.login !== false) {
        const go = await clack.confirm({ message: `Sign in to '${name}' now?`, initialValue: true })
        if (go === true && await loginIsolated(result.configDir)) {
          process.stdout.write(`Signed in. Switch a terminal with: ccuse ${name}\n`)
          return
        }
      }
      process.stdout.write(
        [
          'Not signed in yet. To finish, run this in a terminal:',
          `  ccswitch isolate ${name}`,
          `(or: ccuse ${name} && claude /login)`,
          PRIVATE_WINDOW_TIP,
        ].join('\n') + '\n',
      )
    })

  program
    .command('token <name>')
    .description('capture a long-lived OAuth token for a login profile')
    .action(async (name: string) => {
      if (!profileExists(name, p)) throw new Error(`Unknown profile: ${name}. See: ccswitch list`)
      const profile = loadProfile(name, p)
      if (profile.type !== 'login') throw new Error(`Profile '${name}' is not a login profile.`)
      const token = await captureOAuthToken(tokenCaptureDeps)
      await setSecret(name, token, plat, p, { slot: 'token' })
      saveProfile({ ...profile, hasToken: true, tokenCapturedAt: new Date().toISOString() }, p)
      process.stdout.write(`Captured OAuth token for '${name}'. Per-shell login now works.\n`)
    })

  program
    .command('refresh <name>')
    .option('--token <token>', 'bearer token to store (else read AWS_BEARER_TOKEN_BEDROCK from the environment)')
    .description('replace a bedrock-key profile\'s token in place and re-derive its expiry')
    .action(async (name: string, opts: { token?: string }) => {
      if (!profileExists(name, p)) throw new Error(`Unknown profile: ${name}. See: ccswitch list`)
      const profile = loadProfile(name, p)
      if (profile.type !== 'bedrock-key') {
        throw new Error(`Profile '${name}' is not a bedrock-key profile; refresh only applies to bedrock-key.`)
      }
      const token = opts.token ?? env.AWS_BEARER_TOKEN_BEDROCK
      if (!token) throw new Error('No token to store. Pass --token <t> or set AWS_BEARER_TOKEN_BEDROCK.')
      await setSecret(name, token, plat, p)
      const exp = deriveBedrockKeyExpiry(token)
      const updated: Profile = { ...profile }
      if (exp) updated.credExpiresAt = exp
      else delete updated.credExpiresAt   // new token isn't short-term → clear stale expiry
      saveProfile(updated, p)
      const badge = exp ? ` (expires ${exp.slice(0, 16).replace('T', ' ')} UTC)` : ''
      process.stdout.write(`Refreshed Bedrock token for '${name}'.${badge}\n`)
    })

  program
    .command('add')
    .option('--force', 'overwrite existing profile')
    .description('guided setup (login / api-key / bedrock / bedrock-key / custom)')
    .action(async (opts: { force?: boolean }) => {
      const name = (await clack.text({ message: 'Profile name' })) as string
      if (clack.isCancel(name)) return
      assertValidProfileName(name)
      if (profileExists(name, p) && !opts.force) throw new Error(`Profile '${name}' exists. Use --force.`)
      const type = (await clack.select({
        message: 'Auth type',
        options: [
          { value: 'login', label: 'Subscription login (OAuth)' },
          { value: 'api-key', label: 'API key' },
          { value: 'bedrock', label: 'Bedrock (AWS credentials)' },
          { value: 'bedrock-key', label: 'Bedrock API key' },
          { value: 'custom', label: 'Custom Anthropic-compatible endpoint (DeepSeek, Moonshot, OpenRouter…)' },
        ],
      })) as string
      if (clack.isCancel(type) || !isAuthType(type)) return
      const profile: Profile = { name, type, env: {} }
      if (type === 'api-key') {
        const key = (await clack.password({ message: 'ANTHROPIC_API_KEY' })) as string
        if (clack.isCancel(key)) return
        await setSecret(name, key, plat, p)
      } else if (type === 'bedrock-key') {
        const token = (await clack.password({ message: 'AWS_BEARER_TOKEN_BEDROCK (Bedrock API key)' })) as string
        if (clack.isCancel(token)) return
        const region = (await clack.text({ message: 'AWS_REGION (optional)' })) as string
        if (clack.isCancel(region)) return
        await setSecret(name, token, plat, p)
        profile.env = { CLAUDE_CODE_USE_BEDROCK: '1', ...(region ? { AWS_REGION: region } : {}) }
        const exp = deriveBedrockKeyExpiry(token)
        if (exp) profile.credExpiresAt = exp
      } else if (type === 'bedrock') {
        const awsProfile = (await clack.text({ message: 'AWS_PROFILE' })) as string
        const region = (await clack.text({ message: 'AWS_REGION' })) as string
        profile.env = { CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: awsProfile, AWS_REGION: region }
      } else if (type === 'custom') {
        const baseUrl = (await clack.text({ message: 'ANTHROPIC_BASE_URL (e.g. https://api.deepseek.com/anthropic)' })) as string
        if (clack.isCancel(baseUrl)) return
        if (!baseUrl) throw new Error('ANTHROPIC_BASE_URL is required for a custom endpoint.')
        const token = (await clack.password({ message: 'ANTHROPIC_AUTH_TOKEN (bearer token / provider API key)' })) as string
        if (clack.isCancel(token)) return
        const models = (await clack.text({
          message: `Model overrides (optional, KEY=value comma-separated). Keys: ${CUSTOM_MODEL_KEYS.join(', ')}`,
          placeholder: '',
        })) as string
        if (clack.isCancel(models)) return
        await setSecret(name, token, plat, p)
        profile.env = { ANTHROPIC_BASE_URL: baseUrl, ...(models ? parseModelOverrides(models) : {}) }
      } else {
        clack.log.info(`Launching 'claude auth login' — sign in as the account for '${name}'.`)
        const result = await captureLogin({
          profileName: name,
          profiles: listProfiles(p),
          runInteractive: (cmd, args) => runInteractive(cmd, args),
          readAuthStatus: () => readAuthStatus(),
          readLiveCredential: () => readLiveCredential(plat, p),
          writeLiveCredential: (value) => writeLiveCredential(value, plat, p),
          neutralizeLiveCredential: () => neutralizeLiveCredential(plat, p),
          setSecret: (value) => setSecret(name, value, plat, p),
          confirmDuplicate: async (dupName) => {
            const proceed = await clack.confirm({
              message: `This credential is identical to profile '${dupName}' — you probably didn't log in as a different account. Store it anyway?`,
              initialValue: false,
            })
            return !clack.isCancel(proceed) && proceed === true
          },
          afterCapture: async () => {
            const wantToken = await clack.confirm({ message: 'Capture OAuth token for per-shell use?', initialValue: false })
            if (wantToken === true) {
              try {
                const token = await captureOAuthToken(tokenCaptureDeps)
                await setSecret(name, token, plat, p, { slot: 'token' })
                profile.hasToken = true
                profile.tokenCapturedAt = new Date().toISOString()
              } catch (err: any) {
                process.stderr.write(`Warning: OAuth token capture skipped: ${err?.message ?? err}\n`)
              }
            }
          },
        })
        if (result == null) return
        profile.credHash = result.credHash
        const account = readOAuthAccount(p)
        if (account != null) profile.oauthAccount = account
      }
      const isolate = await clack.confirm({ message: 'Isolate config (separate settings/history/MCP)? Takes effect per-shell only (ccuse), not on global switch.', initialValue: false })
      if (isolate === true) {
        profile.configDir = path.join(p.homesDir, name)
        mkdirSync(profile.configDir, { recursive: true })
        if (existsSync(p.claudeConfigDir)) {
          try {
            cpSync(p.claudeConfigDir, profile.configDir, {
              recursive: true,
              filter: (src) => path.basename(src) !== '.credentials.json',
            })
          } catch (err: any) {
            process.stderr.write(`Warning: failed to seed isolated config dir: ${err?.message ?? err}\n`)
          }
        }
      }
      saveProfile(profile, p)
      process.stdout.write(`Added profile '${name}'.\n`)
    })

  // Bare name → global switch (default command).
  program
    .argument('[name]', 'profile to switch to (asks for one, and for the scope, when omitted)')
    .option('--no-check', 'skip the automatic credential liveness probe (Bedrock SigV4 / Anthropic API key)')
    .option('--local', 'switch this terminal only (what ccuse does)')
    .option('--global', 'switch every terminal, the desktop app and IDEs')
    .option('--unset', 'with --local: put this terminal back on the machine-wide profile')
    .action(async (name: string | undefined, opts: { check: boolean; local?: boolean; global?: boolean; unset?: boolean }) => {
      if (opts.local && opts.global) throw new Error('Use either --local or --global, not both.')
      if (name === undefined && opts.local && opts.unset) {
        if (!hookFile) throw new Error(`${NO_HOOK_HELP}\nOne-off alternative: eval "$(ccswitch env --unset)"`)
        writeHook(buildShellUnset(syntax))
        process.stdout.write(`This terminal now follows the machine-wide profile (${readActive(p)?.name ?? 'none'}).\n`)
        return
      }
      const asked = !name
      let target = name
      if (!target) {
        const profiles = listProfiles(p)
        if (profiles.length === 0) { process.stdout.write('No profiles. Add one with: ccswitch add\n'); return }
        const picked = await clack.select({
          message: 'Switch to',
          ...pickerOptions(profiles, readActive(p)?.name, detectShellProfile(env, profiles)),
        })
        if (clack.isCancel(picked)) return
        target = picked as string
      }
      if (!profileExists(target, p)) throw new Error(`Unknown profile: ${target}. See: ccswitch list`)
      const profile = loadProfile(target, p)

      // Scope: flags win. A profile picked from the menu asks; a profile named
      // on the command line keeps its long-standing meaning (machine-wide).
      let local = opts.local === true
      if (!opts.local && !opts.global && asked) {
        const scope = await clack.select({
          message: `Switch to '${target}' where?`,
          options: [
            { value: 'local', label: 'This terminal only', hint: hookFile ? 'other terminals keep their account' : 'needs: ccswitch setup' },
            { value: 'global', label: 'Everywhere', hint: 'every terminal, desktop app and IDE' },
          ],
        })
        if (clack.isCancel(scope)) return
        local = scope === 'local'
      }
      if (local) { await localSwitch(profile); return }

      const expiredMsg = bedrockExpiredMessage(profile, new Date())
      if (expiredMsg) throw new Error(expiredMsg)
      const expiringMsg = bedrockExpiringWarning(profile, new Date())
      if (expiringMsg) process.stderr.write(`Warning: ${expiringMsg}\n`)
      const result = await globalSwitch(profile, {
        plat, paths: p, now: nowIso(),
        loadSettings, saveSettings, getSecret,
        writeLiveCredential, neutralizeLiveCredential,
        readActive, writeActive,
        writeApiKeyHelper: (prof) => buildApiKeyHelperCommand(prof, plat, p),
        loadProfile, readLiveCredential, setSecret,
        readOAuthAccount, writeOAuthAccount, saveProfile,
      })
      process.stdout.write(
        `Switched every terminal to '${target}' (machine-wide). Restart desktop app / IDE to pick up the change.\n` +
        `For just one terminal next time: ccuse ${target}\n`,
      )
      // "Everywhere" includes this terminal: drop any per-terminal override it had.
      if (hookFile && detectShellProfile(env, listProfiles(p)) !== null) {
        writeHook(buildShellUnset(syntax))
        process.stdout.write('This terminal had its own profile; it now follows the machine-wide one too.\n')
      }
      if (result.warning) {
        process.stderr.write(`\nWarning: ${result.warning}\n`)
      }
      if (opts.check !== false && profile.type === 'bedrock') {
        const awsProfile = profile.env.AWS_PROFILE ?? ''
        try {
          const r = await run('aws', ['sts', 'get-caller-identity', '--profile', awsProfile])
          const w = bedrockLivenessWarning(awsProfile, r.code)
          if (w) {
            process.stderr.write(`\nWarning: ${w}\n`)
            const doLogin = await clack.confirm({ message: `Run 'aws sso login --profile ${awsProfile}' now?`, initialValue: true })
            if (doLogin === true) {
              await runInteractive('aws', ['sso', 'login', '--profile', awsProfile])
            }
          }
        } catch (err: any) {
          process.stderr.write(`\nWarning: liveness check could not run (${err?.message ?? err}). Is the AWS CLI installed?\n`)
        }
      }
      if (opts.check !== false && profile.type === 'api-key') {
        const secret = await getSecret(profile.name, plat, p)
        if (secret) {
          const probe = await probeAnthropicKey(secret)
          if (probe.result === 'invalid') {
            process.stderr.write(`\nError: API key for '${profile.name}' is invalid or revoked (HTTP ${probe.status}). Replace it: ccswitch add\n`)
          } else if (probe.result === 'unknown') {
            process.stderr.write(`\nWarning: could not verify API key (${probe.error ?? `HTTP ${probe.status}`}). It may still work.\n`)
          }
        }
      }
    })

  try {
    await program.parseAsync(argv, { from: 'user' })
    return 0
  } catch (err: any) {
    if (err.code === 'commander.version' || err.code === 'commander.helpDisplayed') return 0
    process.stderr.write(String(err?.message ?? err) + '\n')
    return 1
  }
}
