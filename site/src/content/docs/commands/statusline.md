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

If you already have a status line, ccswitch keeps it and puts the profile in front: `work (me@example.com) | <your status line>`. Your own command runs unchanged and still receives Claude Code's input.

**`ccswitch prompt`** prints the profile the current terminal is on (its own, else the machine-wide one) with no trailing newline, so it can be dropped into a shell prompt or your own status line script. It prints nothing when no profile is active.

## Options

| Option | Description |
|--------|-------------|
| `statusline --remove` | Undo it. If ccswitch added the profile to a status line you already had, yours is put back exactly as it was |
| `statusline --force` | Replace a status line you already have instead of adding to it |
| `prompt --account` | Add the signed-in email of a login profile: `work (me@example.com)`. Other profile types print the name only |

## Examples

```bash
$ ccswitch statusline
main config: status line added
profile 'work': status line added
profile 'client': added the profile in front of your existing status line
New Claude Code sessions show the active profile at the bottom. Undo with: ccswitch statusline --remove

$ ccswitch prompt --account
work (me@example.com)
```

## Using your own status line

To place the profile somewhere else in your own status line script, call ccswitch from it instead (`ccswitch statusline` then reports it as already set up):

```bash
profile=$(ccswitch prompt --account)
```

## Related

- [Shell setup (ccuse)](/ccswitch/getting-started/shell-setup/) — show the profile in your shell prompt
- [ccswitch list / current](/ccswitch/commands/list/) — see every profile and which is active
