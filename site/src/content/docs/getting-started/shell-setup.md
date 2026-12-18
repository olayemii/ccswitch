---
title: Shell setup (ccuse)
description: Install the shell integration for per-terminal switching
---

A program cannot change the environment of the terminal that launched it, so switching a single terminal needs a small shell function. Install it once:

```bash
ccswitch setup
```

`setup` detects zsh, bash or fish from `$SHELL` (or pass one: `ccswitch setup fish`) and adds one line to your shell profile, always on its own line. Running it again changes nothing. Then open a new terminal.

`ccswitch doctor` warns when the integration is not loaded in the current terminal.

## What it installs

For zsh and bash, this line:

```bash
eval "$(command ccswitch shellinit zsh)"
```

For fish, `~/.config/fish/conf.d/ccswitch.fish` containing `command ccswitch shellinit fish | source`.

`ccswitch shellinit` prints two functions: a `ccswitch` wrapper that lets the picker's "This terminal only" choice take effect in your shell, and `ccuse`, a shortcut for `ccswitch <name> --local`.

## Usage

```bash
ccswitch             # pick a profile, then "This terminal only" or "Everywhere"
ccuse work           # this terminal only
ccuse --unset        # back to the machine-wide profile
ccswitch work        # everywhere (every terminal, desktop app, IDE)
```

Each terminal is independent: you can have `work` in one and `personal` in another. `ccswitch current` prints the profile the current terminal is on, and `ccswitch list` marks it with `[this terminal]`.

## Prompt and status line

A per-terminal switch exports `CCSWITCH_PROFILE`, which you can show in your prompt. `ccswitch prompt` prints the effective profile with no trailing newline, for status lines. Add `--account` to include the signed-in email of a login profile.

To show it at the bottom of every Claude Code session, run `ccswitch statusline` once. If you already have a status line it is kept, with the profile added in front (`--force` replaces it instead), and `ccswitch statusline --remove` undoes it. See [ccswitch statusline / prompt](/ccswitch/commands/statusline/).
