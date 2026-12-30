# workstation-lab › the Claude Code coder runs like the CLI

**Issue:** FIX-3322

**Outcome:** A person who hands a coding task to Claude Code in Workstation gets a run that thinks as
hard as Claude Code does in the terminal, can use the keys the operator named, and shows in its feed
which instructions and skills it loaded and which skill it used.

**Input:** A git repository written fresh each run: a `CLAUDE.md` holding a new code word, one
project skill under a new name (`zebra-<hex>`), and two server keys with new names and values, one
named in `WORKSTATION_PASS`. Held-out: another code word, skill name or key must pass too.

**Signal:** `flow-state start` over that repository, one task filed for
`teammates.claude-code` on a conversation's board through the public client; one real Claude Code run. The run's feed
(its run session's items) is read through the public client, as the task popup reads it.

- `effort`: the run's shell prints `CLAUDE_EFFORT` as `high`, and the feed's first line
  (`claude-code-loaded`) says `effort high` as reported, not asked.
- `instructions`: the run's first answer, before any tool, holds the code word, and the first line
  names a `CLAUDE.md`.
- `skills`: the first line lists the repository's skill, and a step reads `Used skill <name>`
  (ui's `toolSubject`, the step naming the feed uses).
- `keys`: the shell prints the named key's value, and nothing for the unnamed key set on the server.

**Anti-game:** Every assertion reads what the run did: its answer, what its shell printed, and the
line and steps in the feed. Never `settingSources`, the `effort` option or the env Workstation built.
The code word, skill name and keys are new every run. A missing line or shell output fails the leg
that reads it. The feed is read in its drawn order, and a line that is not one line ahead of the run's
first answer and step counts as missing.

**Model:** real — Claude Code's own default model, on an Anthropic key (`MY_ANTHROPIC_API_KEY`,
handed to the run as `CLAUDE_CODE_API_KEY`).

**Shared:** the lab's boot is `goals/workstation-lab/lab.mts`.

**Run:** `pnpm tsx goals/workstation-lab/the-claude-coder-runs-like-the-cli/run.mts`

**Controls:**
- `GOAL_CONTROL=no-effort`: Workstation passes no effort. Must FAIL `effort`.
- `GOAL_CONTROL=no-project-settings`: the run loads no project settings. Must FAIL `instructions`
  and `skills`.
- `GOAL_CONTROL=empty-pass`: `WORKSTATION_PASS` unset. Must FAIL `keys`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-19 | this branch, pre-commit | Claude Code default (CLI 2.1.316, Agent SDK 0.3.316) | PASS | `EFFORT=high NAMED=<value> UNNAMED=` from the run's shell; line effort high, not asked; first answer `CODE: <word>` before any tool; line names the worktree's `CLAUDE.md`, lists 19 skills with the repository's; step `Used skill zebra-<hex>` |
| 2026-12-19 | same | same | control `no-effort`: FAIL `effort` as required | shell `EFFORT=medium`; line effort medium, reported |
| 2026-12-19 | same | same | control `no-project-settings`: FAIL `instructions`, `skills` as required | `CODE: NONE`; the line names no `CLAUDE.md` and does not list the skill |
| 2026-12-19 | same | same | control `empty-pass`: FAIL `keys` as required | shell `NAMED= UNNAMED=` |
