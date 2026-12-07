import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Paths } from './platform.js'
import type { Profile } from './types.js'

const NEVER_SHARED = new Set([
  '.credentials.json',
  '.claude.json',
  '.DS_Store',
  'daemon',
  'daemon-auth-cooldown',
  'daemon-auth-status.json',
])

const AUTH_KEYS = ['oauthAccount', 'primaryApiKey', 'customApiKeyResponses']

export interface IsolateResult {
  configDir: string
  linked: string[]
  seededClaudeJson: boolean
}

export function isolateLoginProfile(profile: Profile, p: Paths): IsolateResult {
  const configDir = profile.configDir ?? path.join(p.homesDir, profile.name)
  mkdirSync(configDir, { recursive: true })
  const linked: string[] = []
  if (existsSync(p.claudeConfigDir) && path.resolve(p.claudeConfigDir) !== path.resolve(configDir)) {
    for (const entry of readdirSync(p.claudeConfigDir)) {
      if (NEVER_SHARED.has(entry)) continue
      const target = path.join(configDir, entry)
      if (exists(target)) continue
      symlinkSync(path.join(p.claudeConfigDir, entry), target)
      linked.push(entry)
    }
  }
  const claudeJson = path.join(configDir, '.claude.json')
  let seededClaudeJson = false
  if (!existsSync(claudeJson) && existsSync(p.claudeJsonFile)) {
    try {
      const state = JSON.parse(readFileSync(p.claudeJsonFile, 'utf8'))
      for (const key of AUTH_KEYS) delete state[key]
      writeFileSync(claudeJson, JSON.stringify(state, null, 2), { mode: 0o600 })
      seededClaudeJson = true
    } catch {
      seededClaudeJson = false
    }
  }
  return { configDir, linked, seededClaudeJson }
}

function exists(file: string): boolean {
  try {
    lstatSync(file)
    return true
  } catch {
    return false
  }
}
