import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Paths } from '../src/platform.js'

vi.mock('../src/secretStore.js', () => ({
  resolveLoginKeychain: vi.fn().mockResolvedValue('/Users/me/Library/Keychains/login.keychain-db'),
}))

const { buildApiKeyHelperCommand, captureOAuthToken } = await import('../src/helpers.js')

function tmpPaths(): Paths {
  const dir = mkdtempSync(join(tmpdir(), 'ccs-'))
  return { ccswitchDir: dir, profilesDir: join(dir, 'profiles'), secretsDir: join(dir, 'secrets'), homesDir: join(dir, 'homes'), activeFile: join(dir, 'active.json'), claudeConfigDir: dir, settingsFile: join(dir, 's.json'), credentialsFile: join(dir, 'c.json'), claudeJsonFile: join(dir, 'j.json') }
}

describe('buildApiKeyHelperCommand', () => {
  it('darwin: returns a security find-generic-password command using the resolved login keychain', async () => {
    const p = tmpPaths()
    const cmd = await buildApiKeyHelperCommand({ name: 'k', type: 'api-key', env: {} }, 'darwin', p)
    expect(cmd).toBe("security find-generic-password -s 'ccswitch:k' -a secret -w '/Users/me/Library/Keychains/login.keychain-db'")
    expect(cmd).not.toContain('sk-')
  })

  it('linux: returns a cat command reading the secrets file', async () => {
    const p = tmpPaths()
    const cmd = await buildApiKeyHelperCommand({ name: 'k', type: 'api-key', env: {} }, 'linux', p)
    expect(cmd).toBe(`cat '${join(p.secretsDir, 'k')}'`)
    expect(cmd).not.toContain('sk-')
  })

  it('win32: returns a type command reading the secrets file with windows-style quoting', async () => {
    const p = tmpPaths()
    const cmd = await buildApiKeyHelperCommand({ name: 'k', type: 'api-key', env: {} }, 'win32', p)
    expect(cmd).toBe(`type "${join(p.secretsDir, 'k')}"`)
    expect(cmd).not.toContain('sk-')
  })
})

describe('captureOAuthToken', () => {
  // `claude setup-token` is an interactive TUI: it shows a sign-in URL, may ask
  // for a pasted code, and renders the token on screen. It must own the terminal,
  // so the token is collected by asking the user to paste it afterwards.
  it('runs setup-token attached to the terminal, then returns the pasted token', async () => {
    const runInteractive = vi.fn().mockResolvedValue({ code: 0 })
    const promptToken = vi.fn().mockResolvedValue('  sk-ant-oat01-abc \n')
    expect(await captureOAuthToken({ runInteractive, promptToken })).toBe('sk-ant-oat01-abc')
    expect(runInteractive).toHaveBeenCalledWith('claude', ['setup-token'])
  })
  it('rejoins a token that the terminal wrapped across lines', async () => {
    const runInteractive = vi.fn().mockResolvedValue({ code: 0 })
    const promptToken = vi.fn().mockResolvedValue('sk-ant-oat01-abc\n  def')
    expect(await captureOAuthToken({ runInteractive, promptToken })).toBe('sk-ant-oat01-abcdef')
  })
  it('throws on non-zero exit without prompting', async () => {
    const runInteractive = vi.fn().mockResolvedValue({ code: 1 })
    const promptToken = vi.fn()
    await expect(captureOAuthToken({ runInteractive, promptToken })).rejects.toThrow(/setup-token/)
    expect(promptToken).not.toHaveBeenCalled()
  })
  it('throws when no token is pasted', async () => {
    const runInteractive = vi.fn().mockResolvedValue({ code: 0 })
    await expect(captureOAuthToken({ runInteractive, promptToken: vi.fn().mockResolvedValue(null) })).rejects.toThrow(/no token/i)
    await expect(captureOAuthToken({ runInteractive, promptToken: vi.fn().mockResolvedValue('  ') })).rejects.toThrow(/no token/i)
  })
})
