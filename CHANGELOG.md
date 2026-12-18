# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.2] - 2026-12-18

### Fixed

- Running a shell other than your login shell (for example fish in a terminal
  whose `$SHELL` is still zsh) made a per-terminal switch fail with "The shell
  integration is installed but not loaded in this terminal", and opening a new
  terminal never helped. ccswitch now looks at the shell it was started from
  and only falls back to `$SHELL`, so `ccswitch setup` and the setup prompts
  target the shell you are actually using.

## [0.4.1] - 2026-12-18

### Fixed

- `ccswitch statusline` did nothing for anyone who already had a status line,
  while still reporting that new sessions would show the profile. It now puts
  the profile in front of the existing status line and leaves that command
  otherwise untouched. `--remove` gives the original back exactly, and no
  longer deletes a status line script of your own that calls `ccswitch prompt`.

## [0.4.0] - 2026-12-17

### Added

- `ccswitch statusline` shows the active profile and account at the bottom of
  every Claude Code session by setting `statusLine` in the main `settings.json`
  and in each isolated profile's. An existing status line is left alone unless
  `--force` is given; `--remove` takes the ccswitch one out again.
- `ccswitch prompt --account` adds the signed-in email of a login profile:
  `work (me@example.com)`.

### Changed

- The picker's account hint now also works for isolated login profiles, which
  are signed in inside their own config dir.

## [0.3.1] - 2026-12-17

### Added

- **The picker shows which profile is active.** Bare `ccswitch` marks the
  profile in use (`← active`) and starts the cursor on it. When the terminal
  has its own profile, both are marked: `← active in this terminal` and
  `← active everywhere else`. Highlighting a login profile shows its signed-in
  account (email and organisation).

## [0.3.0] - 2026-12-17

### Added

- **The picker asks where to switch.** Bare `ccswitch` now asks "This terminal
  only" or "Everywhere" after you pick a profile. `ccswitch <name> --local`
  does the per-terminal switch directly, and `ccuse <name>` is a shortcut for
  it. `ccswitch <name>` still switches everywhere, and now says so.
- `ccswitch setup [shell]` installs the shell integration into your shell
  profile for zsh, bash or fish. It always starts a new line (appending with
  `echo … >> ~/.zshrc` could glue the hook onto the previous line and break
  both), skips if already installed, and repairs a glued hook.
- **First-run setup offer.** The first interactive run without the shell
  integration asks whether to install it (default yes). It is never installed
  silently, a "no" is remembered, and commands whose output is read by a shell
  or script (`env`, `current`, `prompt`, `shellinit`) never prompt. Choosing a
  per-terminal switch without the integration offers it again.
- `ccswitch prompt` prints the profile the terminal is on with no newline, for
  shell prompts and status lines. Per-terminal switches also export
  `CCSWITCH_PROFILE`.
- `ccswitch isolate <name>` offers to run the sign-in straight away
  (`--no-login` to skip) and explains how to keep other `claude.ai` browser
  tabs from switching account.

- `ccswitch isolate <name>` gives a login profile its own config dir so
  `ccuse <name>` switches a single shell using the normal OAuth sign-in, with
  no `claude setup-token` needed. Settings, skills, plugins, `CLAUDE.md`,
  projects and history are symlinked from the main config; only the login is
  separate.

- fish support: `ccswitch shellinit fish` prints the integration in fish
  syntax (`set -gx` / `set -e`).

### Changed

- `ccswitch shellinit` now prints a `ccswitch` wrapper function as well as
  `ccuse`, which is what lets "This terminal only" change the calling shell.
  An existing `eval "$(ccswitch shellinit)"` line picks this up automatically.
  For fish, use `ccswitch setup fish` instead of saving `ccuse.fish`.
- A per-terminal switch now clears every managed variable before applying the
  profile, so nothing from the previous per-terminal profile lingers.
- `ccswitch current` prints the profile the current terminal is on (noting on
  stderr when that differs from the machine-wide one), and `ccswitch list`
  marks `[this terminal]`, `[isolated]` and `[isolated, not signed in]`.
- `ccswitch doctor` warns when the shell integration is not loaded, and shows
  the terminal's own profile when it has one.
- Switching a terminal to an isolated login profile that has never been signed
  in now warns and offers to sign in, where it used to drop you into a
  logged-out shell silently.
- A machine-wide switch run from a terminal that is on an isolated profile now
  acts on the main config. It used to write settings and account state into
  the isolated copy.
- `ccswitch env <name>` for a login profile without a captured token now
  works when the profile has an isolated config dir, exporting only
  `CLAUDE_CONFIG_DIR`. Without either, the error points to both `isolate`
  and `token`.
- README: replaced the macOS keychain caveat. Current Claude Code stores the
  login per config dir, so separate logins per shell work on macOS.

### Fixed

- `ccswitch token <name>` (and the token step of `ccswitch add`) sat silently
  with no output. `claude setup-token` is an interactive screen that shows a
  sign-in URL and may ask for a pasted code, but it was run with its output
  captured, so none of that was visible. It now runs attached to the terminal,
  and ccswitch asks you to paste the token it prints.

## [0.2.1] - 2026-07-24

### Fixed

- `ccswitch --version` reported `0.1.0` on the 0.2.0 release. The version was a
  hardcoded literal in `src/cli.ts` and silently desynced from `package.json` at
  the version bump. It is now read from `package.json` at runtime, which
  resolves correctly from both the source tree and the published bundle, and a
  test pins the two together so they cannot drift again.

## [0.2.0] - 2026-07-24

### Added

- **New `custom` auth type** for Anthropic-compatible endpoints — DeepSeek,
  Moonshot, OpenRouter, self-hosted vLLM, corporate proxies. Sets
  `ANTHROPIC_BASE_URL` and authenticates with `ANTHROPIC_AUTH_TOKEN`, which the
  `api-key` type cannot do (it is hardwired to `api.anthropic.com`). Available
  through `ccswitch add`, `ccswitch save <name> --type custom`, `ccswitch env`
  and `ccuse`. Thanks to [@iPurpl3x](https://github.com/iPurpl3x) ([#1]).
- **Model routing overrides** for custom endpoints, since third-party providers
  rarely use Anthropic's model names. `ANTHROPIC_MODEL`,
  `ANTHROPIC_DEFAULT_{OPUS,SONNET,HAIKU}_MODEL` and `CLAUDE_CODE_SUBAGENT_MODEL`
  can be pinned per profile. Any other key is rejected, so a typo cannot inject
  arbitrary settings ([#1]).
- **`doctor` now detects custom-endpoint leakage.** An `ANTHROPIC_AUTH_TOKEN`
  left in `settings.json` while a non-custom profile is active is reported as an
  error (it overrides that profile's credentials); a leftover
  `ANTHROPIC_BASE_URL` is reported as a warning, since its credentials would be
  sent to that endpoint. This catches base URLs and tokens that reached
  `settings.json` some way other than a switch — a hand-edit, or a
  `save --type custom` on a profile that was never activated — which the
  managed-key mechanism cannot clear on its own.
- `doctor` shows the endpoint `base url:` for an active custom profile, and a
  masked credential preview for custom profiles alongside `api-key` and
  `bedrock-key`.

### Fixed

- **`save --type custom` no longer leaves a plaintext token behind.** It moves
  `ANTHROPIC_AUTH_TOKEN` into the OS secret store and deletes the plaintext copy
  from `settings.json`. Previously the copy survived, and because `switch` only
  clears keys it previously managed, it outlived a later switch — silently
  authenticating the next profile against the custom endpoint. The command now
  prints how to restore it (`ccswitch <name>`).

### Changed

- `ANTHROPIC_BASE_URL` and the model-routing keys are now **managed keys**, so
  switching to any other profile clears them. Without this a stale base URL from
  a custom endpoint would reroute a subscription profile — sending its OAuth
  credential to a third-party host ([#1]).
- `ccswitch env --unset` and `ccuse --unset` also clear `ANTHROPIC_BASE_URL` and
  the model-routing keys ([#1]).

### Documentation

- New [Custom endpoint](https://olayemii.github.io/ccswitch/auth-types/custom/)
  auth-type guide, plus custom-endpoint coverage in the `add`, `save`, `env`,
  `doctor`, `refresh` and `list` command pages, the credential-storage concept
  page, and the README.
- Documented two existing limitations: switching to a `custom` profile runs no
  liveness probe, and `ccswitch refresh` is `bedrock-key`-only (rotate a custom
  token with `ccswitch add --force`).

## [0.1.0] - 2026-07-11

Initial release.

### Added

- Global and per-shell profile switching for Claude Code across macOS, Windows
  and Linux.
- Auth types: `login` (subscription OAuth), `api-key`, `bedrock` (AWS SigV4
  credentials) and `bedrock-key` (Bedrock bearer token).
- Secrets held in the OS secret store — macOS keychain, Windows Credential
  Manager, libsecret on Linux — never in profile JSON.
- Expiry tracking for short-lived Bedrock tokens, with blocking on switch to an
  expired profile and `ccswitch refresh` to replace one in place.
- Liveness probes: Anthropic API key validation and `aws sts get-caller-identity`
  for SigV4 profiles, skippable with `--no-check`.
- `ccswitch doctor` for configuration drift diagnosis, `ccswitch shellinit` /
  `ccuse` for per-shell switching, and optional per-profile config isolation via
  `CLAUDE_CONFIG_DIR`.

[#1]: https://github.com/olayemii/ccswitch/pull/1
[0.4.2]: https://github.com/olayemii/ccswitch/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/olayemii/ccswitch/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/olayemii/ccswitch/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/olayemii/ccswitch/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/olayemii/ccswitch/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/olayemii/ccswitch/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/olayemii/ccswitch/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/olayemii/ccswitch/releases/tag/v0.1.0
