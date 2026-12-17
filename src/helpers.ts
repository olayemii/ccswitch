import { join } from 'node:path'
import { resolveLoginKeychain } from './secretStore.js'
import type { Profile, Platform } from './types.js'
import type { Paths } from './platform.js'

function singleQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}

function doubleQuoteWin(value: string): string {
  return `"${value.replace(/"/g, '""')}"`
}

export async function buildApiKeyHelperCommand(profile: Profile, plat: Platform, paths: Paths): Promise<string> {
  if (plat === 'darwin') {
    const keychain = await resolveLoginKeychain()
    const service = singleQuote(`ccswitch:${profile.name}`)
    return `security find-generic-password -s ${service} -a secret -w ${singleQuote(keychain)}`
  }
  if (plat === 'win32') {
    const file = join(paths.secretsDir, profile.name)
    return `type ${doubleQuoteWin(file)}`
  }
  const file = join(paths.secretsDir, profile.name)
  return `cat ${singleQuote(file)}`
}

export interface CaptureOAuthTokenDeps {
  runInteractive: (cmd: string, args: string[]) => Promise<{ code: number }>
  promptToken: () => Promise<string | null>
}

// `claude setup-token` is an interactive TUI: it prints a sign-in URL, may ask
// for a pasted authorization code, and renders the resulting token on screen.
// Capturing its stdout (as this used to) hides all of that — the command sits
// silently with no URL and no way to paste the code — and stdout is a rendered
// screen, not a bare token. So let it own the terminal, then have the user paste
// the token it displayed.
export async function captureOAuthToken(deps: CaptureOAuthTokenDeps): Promise<string> {
  const { code } = await deps.runInteractive('claude', ['setup-token'])
  if (code !== 0) throw new Error(`claude setup-token failed (exit ${code})`)
  // A long token wraps in the terminal, so a paste can carry line breaks/indent.
  const token = ((await deps.promptToken()) ?? '').replace(/\s+/g, '')
  if (!token) throw new Error('No token provided — nothing stored.')
  return token
}
