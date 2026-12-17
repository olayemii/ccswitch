---
title: Switching profiles
description: Switch between profiles globally or per-shell
---

## Global switch

```bash
ccswitch work
```

This changes the active profile for the entire machine — CLI, desktop app, and IDE extensions all follow it. You'll need to restart the desktop app or IDE to pick up the change (they cache the token in memory).

## Interactive picker

Run `ccswitch` with no arguments to get an interactive menu:

```bash
ccswitch
```

The profile in use is marked and the cursor starts on it:

```
◆  Switch to
│  ● work (login)  ← active        (me@example.com — Acme)
│  ○ personal (login)
│  ○ bedrock-prod (bedrock-key)
```

When the terminal has its own profile, both are marked: `← active in this terminal` and `← active everywhere else`. Highlighting a login profile shows its signed-in account.

After you pick, it asks whether to switch this terminal only or everywhere.

## Seeing which account is active

- `ccswitch current` prints the profile this terminal is on.
- `ccswitch statusline` shows the profile and account at the bottom of every Claude Code session — see [ccswitch statusline / prompt](/ccswitch/commands/statusline/).

## Per-shell switch

To switch only the current terminal (leaving other terminals and the desktop app unchanged):

```bash
ccuse work
```

This exports the right environment variables for that profile into your current shell. Different terminals can use different profiles simultaneously.

To clear the per-shell override:

```bash
ccuse --unset
```

:::note
Per-shell switching requires shell setup — see [Shell setup (ccuse)](/ccswitch/getting-started/shell-setup/).
:::
