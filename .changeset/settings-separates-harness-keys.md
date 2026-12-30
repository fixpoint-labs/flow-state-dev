---
"@flow-state-dev/workstation": minor
---

Settings shows each key under the one job it does (FIX-3430). *Direct API* holds the keys model calls use, as a list in the order accounts are tried: drag one, use its arrows, or choose *Never ask*. *Harnesses* holds Claude Code, Codex and Cursor, each with its own key or the sign-in it runs on. GitHub is under *Other services*.

**If coding ran on `ANTHROPIC_API_KEY`, act once:** sign in with `claude` on the machine, or add a Claude Code key under *Harnesses* (`CLAUDE_CODE_API_KEY`). `WORKSTATION_PASS` and the `pass` setting refuse a direct key by name, and `FSD_CLAUDE_CODE_AUTH` is gone.

With `compose.yaml`, a key you don't set where Docker runs can now be added in Settings. It showed as set and couldn't be changed. If you copied the file, copy it again.

Docs: Workstation settings page (Direct API, Harnesses and Other services in place of Keys and When an account runs out); Workstation deploy page (`CLAUDE_CODE_API_KEY` in the environment).
