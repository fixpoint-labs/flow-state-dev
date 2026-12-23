---
"@flow-state-dev/teammates": minor
---

**Ask a teammate to "have Codex do this" and Codex does it** (FIX-3351). Teammates has one coder per coding agent, Claude Code, Codex and Cursor, in place of one Coder, and *Code with* is gone.

- **Preferred coder**, in *Edit teammate* and *Hire a teammate*, is who gets a coding task when you name nobody. With none set, the only coder ready gets it; with several ready, you are asked.
- **Each teammate's header counts the coders it can use**, not every agent on the machine, and marks the preferred one. *Re-run on* files the task for the other coder.
- **Gone, and refused by name at start:** the `harness` setting and `TEAMMATES_HARNESS`, and `harness` on `openTeammates`. Set a *Preferred coder* instead. A saved teammate that lists `teammates.coder` is told the new ids: `teammates.claude-code`, `teammates.codex`, `teammates.cursor`.

Docs: the Teammates starter page and README, the environment reference.
