# ccswitch — Claude account switcher

[![npm version](https://img.shields.io/npm/v/@olayemii/ccswitch.svg?color=f59e0b)](https://www.npmjs.com/package/@olayemii/ccswitch)
[![license: MIT](https://img.shields.io/badge/license-MIT-f59e0b.svg)](LICENSE)
[![docs](https://img.shields.io/badge/docs-olayemii.github.io%2Fccswitch-f59e0b.svg)](https://olayemii.github.io/ccswitch/)

**📖 Docs & guide → https://olayemii.github.io/ccswitch/**

Switch the active Claude Code account between any number of profiles —
subscription logins, API keys, Bedrock (AWS credentials), Bedrock API keys,
and custom Anthropic-compatible endpoints — across macOS, Windows, and Linux.
Supports two modes:

- **Global switch** — change the active account for the whole machine (CLI,
  desktop app, IDE extensions all follow it). One active account at a time.
- **Per-shell** — set the account for the current terminal only, so different
  accounts can run in parallel windows.

## Install

```bash
npm install -g @olayemii/ccswitch
```

Or from source:

```bash
git clone https://github.com/olayemii/ccswitch.git
cd ccswitch
npm install && npm run build && npm link
```

Either way puts `ccswitch` on your `PATH` (bin entry `ccswitch` → `dist/bin.js`).
Requires Node >= 18.

## Commands

```
ccswitch                    interactive picker; asks "this terminal only" or
                            "everywhere" after you pick a profile
ccswitch <name>             switch everywhere (machine-wide) directly
ccswitch <name> --local     switch this terminal only (same as: ccuse <name>)
ccuse <name>                shortcut: switch this terminal only
ccuse --unset               put this terminal back on the machine-wide profile
ccswitch setup [shell]      install the shell integration into your shell
                            profile (zsh, bash or fish; detected from $SHELL)
ccswitch shellinit [shell]  print the shell integration (what setup installs)
ccswitch env <name>         print export statements for the current shell
ccswitch env --unset        print unset statements to clear this shell
ccswitch save <name> --type <login|api-key|bedrock|bedrock-key|custom>
                            snapshot current live state into a profile
                            (--type is required; bedrock-key reads
                            $AWS_BEARER_TOKEN_BEDROCK from the environment)
ccswitch add                guided setup (login / api-key / bedrock /
                            bedrock-key / custom; config isolation; optional
                            token capture)
ccswitch help               overview of auth types and common commands
ccswitch isolate <name>     give a login profile its own config dir so ccuse
                            switches one shell with your OAuth sign-in
ccswitch token <name>       capture a long-lived OAuth token (claude setup-token)
                            for a login profile, enabling per-shell on macOS
ccswitch refresh <name>     replace a bedrock-key profile's bearer token in
                            place and re-derive its expiry (reads --token or
                            $AWS_BEARER_TOKEN_BEDROCK)
ccswitch list               show profiles; * marks the machine-wide one,
                            [this terminal] the one this terminal is on
ccswitch current            print the profile this terminal is on
ccswitch prompt             same, bare (no newline) for prompts/status lines
ccswitch prompt --account   same, plus the signed-in email: work (me@example.com)
ccswitch statusline         show the active profile and account at the bottom of
                            every Claude Code session (--remove to undo)
ccswitch doctor             diagnose active profile (name, type, config,
                            masked credential, account, token age)
ccswitch remove <name>      delete a profile (+ its secret and isolated dir)
```

## Global switch

```bash
ccswitch <name>
```

Backs up the current `settings.json` (timestamped), patches only the managed
keys it controls, applies the profile's credential (login / api-key /
bedrock), and writes the active-profile pointer. Affects the CLI, desktop
app, and IDE extensions since they read the shared config and credential
store.

**Caveats:**
- The desktop app and IDE cache the token in memory — restart them after a
  global switch.
- When switching **from** a Bedrock profile **to** a non-Bedrock profile (login
  or api-key), environment variables like `CLAUDE_CODE_USE_BEDROCK` and
  `AWS_BEARER_TOKEN_BEDROCK` may persist in your current shell session and take
  precedence over the new profile. Open a new terminal to ensure the switch
  takes effect, or manually unset the environment variables:
  ```bash
  unset CLAUDE_CODE_USE_BEDROCK AWS_BEARER_TOKEN_BEDROCK AWS_REGION AWS_PROFILE
  ```

## Doctor

```bash
ccswitch doctor
```

Diagnoses the active profile, showing its authentication details and configuration:

```
Active profile details:
  name:        work
  type:        bedrock-key
  config dir:  (default)
  credential:  sk-ant…a3f9 (len 108)
```

Fields shown depend on profile type:
- **All types:** name, type, config directory (path or "(default)")
- **api-key / bedrock-key / custom:** `credential:` — a masked preview of the stored secret (first 6 characters + last 4 characters + total length; secrets under 12 characters show only the last 4 characters)
- **custom:** `base url:` — the endpoint the profile points at
- **login:** `account:` (email — org, or email alone) and `token:` (captured N days ago (YYYY-MM-DD), or "present, capture date unknown", or "none captured")
- **No active profile:** a single line: `No active profile.`

Secrets are always masked — a full secret is never printed.

## Per-shell switch

```bash
eval "$(ccswitch env <name>)"
```

Prints `export` statements for the current shell only — nothing global
changes. This is what lets you run different accounts in parallel terminal
windows. To clear a shell's overrides:

```bash
eval "$(ccswitch env --unset)"
```

### Shell integration (`setup`, `ccuse`)

A program cannot change the environment of the terminal that launched it, so
switching a single terminal needs a small shell function. Install it once:

```bash
ccswitch setup        # detects zsh / bash / fish from $SHELL
```

`setup` adds one line to your shell profile (`~/.zshrc`, `~/.bash_profile` or
`~/.bashrc`, or `~/.config/fish/conf.d/ccswitch.fish`), always on its own
line, and does nothing if it is already there. Open a new terminal afterwards.
`ccswitch doctor` warns when the integration is not loaded.

You do not have to remember this step: the first time you run ccswitch
interactively without the integration, it offers to install it. It never edits
your shell profile without asking, and if you say no it will not ask again
(run `ccswitch setup` whenever you change your mind).

With it loaded:

```bash
ccswitch              # pick a profile, then "This terminal only" or "Everywhere"
ccuse <name>          # shortcut for: ccswitch <name> --local
ccuse --unset         # back to the machine-wide profile
```

`ccswitch <name>` (no flag) switches everywhere, as before, and says so. If the
terminal you run it in had its own profile, that override is dropped so
"everywhere" includes it.

`ccswitch current` prints the profile the current terminal is actually on, and
notes on stderr when that differs from the machine-wide one. `ccswitch list`
marks the machine-wide profile with `*` and the terminal's own with
`[this terminal]`.

### Showing the profile in your prompt

A per-terminal switch exports `CCSWITCH_PROFILE`, which is the cheapest thing
to show in a shell prompt:

```bash
PROMPT='${CCSWITCH_PROFILE:+[$CCSWITCH_PROFILE] }'$PROMPT   # zsh, with setopt prompt_subst
```

`ccswitch prompt` prints the effective profile (the terminal's own, else the
machine-wide one) with no trailing newline, for status lines. With `--account`
it adds the signed-in email of a login profile: `work (me@example.com)`.

### Showing the account inside Claude Code

```bash
ccswitch statusline
```

Sets Claude Code's `statusLine` to `ccswitch prompt --account`, so every session
shows which profile and account it is running on. It writes to the main
`settings.json` and to the one in each isolated profile's config dir, and
backs each file up first. If you already have a status line, the profile is
put in front of it (`work (me@example.com) | <your status line>`) and yours
keeps working as before; pass `--force` to replace it instead.
`ccswitch statusline --remove` undoes it and gives your original status line
back unchanged. Run it again after adding a new isolated profile only if that
profile's config was not copied from one that already had it.

### Config isolation is per-shell only

`ccswitch add` can give a profile an isolated config dir (its own
`settings.json`, history, and MCP config). Isolation is carried by the
`CLAUDE_CONFIG_DIR` environment variable, so it only takes effect in a shell
that has that variable exported — i.e. via `ccuse <name>` / `ccswitch env
<name>`. A **global** switch (`ccswitch <name>`) cannot set an environment
variable for the desktop app or IDE, so it uses the shared config and prints a
warning reminding you to use `ccuse <name>` if you want the isolated config.

## Bedrock API keys (`bedrock-key`)

Amazon Bedrock API keys authenticate with a bearer token that Claude Code
reads from the `AWS_BEARER_TOKEN_BEDROCK` environment variable (alongside
`CLAUDE_CODE_USE_BEDROCK=1`). This is distinct from the `bedrock` type, which
uses AWS SigV4 credentials via a named `AWS_PROFILE`.

Create one interactively with `ccswitch add` (choose **Bedrock API key**), or
snapshot the token currently in your environment:

```bash
export AWS_BEARER_TOKEN_BEDROCK=<your-bedrock-api-key>
ccswitch save bedrock-prod --type bedrock-key   # also captures $AWS_REGION if set
```

The bearer token is held in the OS secret store (keychain on macOS), not in
the profile JSON. `AWS_REGION` is optional — Claude Code falls back to your
profile's region, then `us-east-1`.

**Plaintext caveat for global switch.** Claude Code has no runtime helper that
can source a Bedrock bearer token from a command (unlike `apiKeyHelper` for
API keys, which is skipped entirely when `CLAUDE_CODE_USE_BEDROCK=1`). So a
global `ccswitch bedrock-prod` writes `AWS_BEARER_TOKEN_BEDROCK` into
`settings.json` in **plaintext**. It is a managed key, so switching to any
other profile removes it again — the token only sits on disk while the
`bedrock-key` profile is the active global profile. The per-shell flow
(`ccuse bedrock-prod`) keeps the token in the keychain and exports it only
into that shell.

## Short-lived Bedrock tokens

Short-term Bedrock API keys (`bedrock-api-key-…`) carry an embedded expiry
(commonly 12 hours). ccswitch reads that expiry automatically when you `save`,
`add`, or `refresh` a `bedrock-key` profile — no extra prompts — and records it
on the profile.

- **doctor / list** show the remaining time, e.g. `expires: in 3h`,
  `EXPIRING (12m)`, or `EXPIRED (2h ago)`.
- **Switching** to an expired `bedrock-key` profile (globally or via
  `ccswitch env`) is **blocked** with a message pointing at `ccswitch refresh`.
- **`ccswitch refresh <name>`** stores a fresh token (from `--token` or
  `$AWS_BEARER_TOKEN_BEDROCK`) in place and re-derives the expiry, without
  recreating the profile.

Long-term keys (`ABSK…`) and any token whose expiry can't be parsed are left
**untracked** — no warnings and no blocking, exactly as before.

For the SigV4 `bedrock` type (AWS credentials behind a named `AWS_PROFILE`),
ccswitch doesn't hold the credentials, so it can't track their expiry. Pass
`--check` on a global switch to run an opt-in `aws sts get-caller-identity`
liveness probe that warns (never blocks) if the credentials look stale:

```bash
ccswitch my-bedrock-profile --check
```

## Custom Anthropic-compatible endpoints (`custom`)

A `custom` profile points Claude Code at any Anthropic-compatible API —
DeepSeek, Moonshot, OpenRouter, a self-hosted vLLM, or a corporate proxy. It
sets `ANTHROPIC_BASE_URL` and authenticates with `ANTHROPIC_AUTH_TOKEN`. The
`api-key` type can't do this: it always talks to `api.anthropic.com`.

Create one with `ccswitch add` (choose **Custom Anthropic-compatible
endpoint**), which prompts for the base URL, the token, and optional model
overrides. Or snapshot what's already in `settings.json`:

```bash
ccswitch save deepseek --type custom
```

Because endpoints rarely use Anthropic's model names, a profile can pin its
own via a comma-separated `KEY=value` list at the `add` prompt:

```
ANTHROPIC_MODEL=deepseek-v4-pro,ANTHROPIC_DEFAULT_HAIKU_MODEL=deepseek-v4-flash
```

Only `ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_{OPUS,SONNET,HAIKU}_MODEL` and
`CLAUDE_CODE_SUBAGENT_MODEL` are accepted — anything else is rejected, so a
typo can't inject arbitrary settings.

The token lives in the OS secret store; the profile JSON holds only the base
URL and model overrides. Global switch has the same **plaintext caveat** as
`bedrock-key` — the token is written into `settings.json` while the profile is
active. All of these keys are managed, so switching to another profile clears
them; that matters more here than elsewhere, because a leftover
`ANTHROPIC_BASE_URL` would send the next profile's credentials to this
endpoint. `ccswitch doctor` reports that situation if a base URL or token ever
reaches `settings.json` some way other than a switch.

Two rough edges worth knowing: switching to a `custom` profile runs **no
liveness probe** (endpoints vary too much for a shared health check), and
`ccswitch refresh` is `bedrock-key`-only — rotate a custom token with
`ccswitch add --force`.

## Per-shell OAuth login (`isolate`)

A `login` profile can run in one shell while other shells and the desktop app
stay on a different account, using your normal OAuth sign-in:

```bash
ccswitch isolate work          # once: own config dir, then offers to sign in
ccuse work                     # from then on: switch only this shell
```

`isolate` offers to run the sign-in for you (skip with `--no-login`). The
sign-in page opens in your default browser and signs every `claude.ai` tab in
that browser profile into the account you authorise; to avoid that, copy the
URL (press `c`) into a private window or another browser profile. If you
`ccuse` an isolated profile that has not been signed in yet, ccswitch says so
and offers to sign in; `ccswitch list` shows it as `[isolated, not signed in]`.

`isolate` creates `~/.ccswitch/homes/<name>` and symlinks everything in your
main Claude config into it (settings, skills, plugins, agents, `CLAUDE.md`,
projects and history), so the shell behaves exactly like your usual setup.
Only the login is separate: Claude Code keys its stored credential to the
config dir, so the isolated dir starts signed out and keeps its own login once
you sign in. `.credentials.json` and the auth fields of `.claude.json` are
never shared; the rest of `.claude.json` (MCP servers, onboarding state) is
copied once.

Running `isolate` again is safe: it links anything new and leaves existing
files and the stored login alone. `ccswitch remove <name>` deletes the
isolated dir; the symlinks are removed without touching your main config.

If Claude Code rewrites a shared file such as `settings.json` inside the
isolated dir, that file becomes a local copy and stops following your main
config. Delete it and run `ccswitch isolate <name>` to relink it.

### Long-lived tokens (`token`)

Instead of `isolate`, a login profile can use a long-lived token captured
with `ccswitch token <name>` (wraps `claude setup-token`). `ccswitch env`
then exports `CLAUDE_CODE_OAUTH_TOKEN`. Tokens last about a year and
`ccswitch` warns as they age. A login profile with neither an isolated config
dir nor a token cannot be used per-shell, and `ccswitch env` says so.

## Development

```bash
npx vitest run     # run the test suite
npm run typecheck   # tsc --noEmit
npm run build       # bundle with tsup → dist/bin.js
```
