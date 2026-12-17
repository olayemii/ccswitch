import os from 'node:os'
import path from 'node:path'
import type { Platform } from './types.js'

export interface Paths {
  ccswitchDir: string
  profilesDir: string
  secretsDir: string
  homesDir: string
  activeFile: string
  claudeConfigDir: string
  settingsFile: string
  credentialsFile: string
  claudeJsonFile: string
}

export function getPlatform(): Platform {
  const p = process.platform
  if (p === 'darwin' || p === 'win32' || p === 'linux') return p
  return 'linux'
}

export function usesKeychain(plat: Platform): boolean {
  return plat === 'darwin'
}

function homeDir(env: NodeJS.ProcessEnv, plat: Platform): string {
  const h = plat === 'win32' ? env.USERPROFILE : env.HOME
  return h ?? os.homedir()
}

export function paths(env: NodeJS.ProcessEnv = process.env, plat: Platform = getPlatform()): Paths {
  const home = homeDir(env, plat)
  const ccswitchDir = path.join(home, '.ccswitch')
  // A terminal switched per-shell onto an isolated profile has CLAUDE_CONFIG_DIR
  // pointing inside ~/.ccswitch/homes. That is never the machine's main config:
  // a machine-wide switch run from such a terminal must still act on the real
  // one, not write settings and account state into the isolated copy.
  const homesDir = path.join(ccswitchDir, 'homes')
  const envDir = env.CLAUDE_CONFIG_DIR
  const override = envDir && !path.resolve(envDir).startsWith(homesDir + path.sep) ? envDir : undefined
  const claudeConfigDir = override ?? path.join(home, '.claude')
  // .claude.json is Claude Code's global state file — a sibling of ~/.claude,
  // not inside it. It moves alongside CLAUDE_CONFIG_DIR when set.
  const claudeJsonDir = override ?? home
  return {
    ccswitchDir,
    profilesDir: path.join(ccswitchDir, 'profiles'),
    secretsDir: path.join(ccswitchDir, 'secrets'),
    homesDir,
    activeFile: path.join(ccswitchDir, 'active.json'),
    claudeConfigDir,
    settingsFile: path.join(claudeConfigDir, 'settings.json'),
    credentialsFile: path.join(claudeConfigDir, '.credentials.json'),
    claudeJsonFile: path.join(claudeJsonDir, '.claude.json'),
  }
}
