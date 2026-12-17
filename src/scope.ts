import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { Profile } from './types.js'
import { formatAccount } from './doctor.js'

// Which profile this terminal was switched to on its own (ccuse / "this
// terminal only"), or null when it simply follows the machine-wide profile.
export function detectShellProfile(env: NodeJS.ProcessEnv, profiles: Profile[]): string | null {
  const named = env.CCSWITCH_PROFILE
  if (named && profiles.some((p) => p.name === named)) return named
  const dir = env.CLAUDE_CONFIG_DIR
  if (dir) {
    const match = profiles.find((p) => p.configDir && path.resolve(p.configDir) === path.resolve(dir))
    if (match) return match.name
  }
  return null
}

// Whether an isolated config dir has been signed in. Claude Code caches the
// signed-in identity as `oauthAccount` in that dir's .claude.json; `isolate`
// strips it when seeding, so its presence means a login happened there.
export function isolatedSignedIn(configDir: string): boolean {
  const file = path.join(configDir, '.claude.json')
  if (!existsSync(file)) return false
  try {
    return JSON.parse(readFileSync(file, 'utf8')).oauthAccount != null
  } catch {
    return false
  }
}

// The signed-in identity of a login profile (Claude Code's cached
// `oauthAccount`), or null. An isolated profile is signed in inside its own
// config dir, so that copy is the current one; otherwise use what was cached
// on the profile when it was saved or last switched away from.
export function profileAccount(profile: Profile): unknown | null {
  if (profile.type !== 'login') return null
  if (profile.configDir) {
    try {
      const own = JSON.parse(readFileSync(path.join(profile.configDir, '.claude.json'), 'utf8')).oauthAccount
      if (own != null) return own
    } catch {
      // not signed in there (or unreadable): fall back to the cached copy
    }
  }
  return profile.oauthAccount ?? null
}

export function accountEmail(account: unknown): string | null {
  const email = (account as Record<string, unknown> | null)?.emailAddress
  return typeof email === 'string' && email !== '' ? email : null
}

export interface PickerOption { value: string; label: string; hint?: string }

// Options for the interactive picker. The profile in use is marked in the
// label (clack only shows a hint on the highlighted row, so a hint alone would
// hide it) and is where the cursor starts. When this terminal has its own
// profile, both it and the machine-wide one are marked, since they differ.
export function pickerOptions(
  profiles: Profile[],
  active: string | undefined,
  shellProfile: string | null,
): { options: PickerOption[]; initialValue: string | undefined } {
  const split = shellProfile !== null && shellProfile !== active
  const options = profiles.map((prof) => {
    const mark = split && prof.name === shellProfile ? 'active in this terminal'
      : split && prof.name === active ? 'active everywhere else'
      : prof.name === active ? 'active'
      : null
    const account = formatAccount(profileAccount(prof))
    return {
      value: prof.name,
      label: `${prof.name} (${prof.type})${mark ? `  ← ${mark}` : ''}`,
      ...(account ? { hint: account } : {}),
    }
  })
  const current = shellProfile ?? active
  return { options, initialValue: profiles.some((x) => x.name === current) ? current : undefined }
}
