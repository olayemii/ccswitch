---
title: ccswitch statusline / prompt
description: Keep the active profile and account on screen
---

## Synopsis

```
ccswitch statusline [--remove] [--force]
ccswitch prompt [--account]
```

## Description

**`ccswitch statusline`** makes every Claude Code session show which profile and account it is running on, at the bottom of the screen. It sets Claude Code's `statusLine` setting to `ccswitch prompt --account`.

It writes to the main `settings.json` and to the one inside each isolated profile's config dir, since those have their own settings. Each file is backed up first. Open a new Claude Code session to see it.

**`ccswitch prompt`** prints the profile the current terminal is on (its own, else the machine-wide one) with no trailing newline, so it can be dropped into a shell prompt or your own status line script. It prints nothing when no profile is active.

## Options

| Option | Description |
|--------|-------------|
| `statusline --remove` | Take the ccswitch status line out again. A status line that is not from ccswitch is left alone |
| `statusline --force` | Replace a status line you already have. Without it, an existing status line is never overwritten |
| `prompt --account` | Add the signed-in email of a login profile: `work (me@example.com)`. Other profile types print the name only |

## Examples

```bash
$ ccswitch statusline
main config: status line added
profile 'work': status line added
profile 'client': already has a different status line; left it alone
To replace it: ccswitch statusline --force   (or add this to your own: ccswitch prompt --account)
New Claude Code sessions show the active profile at the bottom.

$ ccswitch prompt --account
work (me@example.com)
```

## Using your own status line

If you already have a status line script, keep it and call ccswitch from it:

```bash
profile=$(ccswitch prompt --account)
```

## Related

- [Shell setup (ccuse)](/ccswitch/getting-started/shell-setup/) — show the profile in your shell prompt
- [ccswitch list / current](/ccswitch/commands/list/) — see every profile and which is active
