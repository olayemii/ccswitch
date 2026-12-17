import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { Profile } from './types.js'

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
