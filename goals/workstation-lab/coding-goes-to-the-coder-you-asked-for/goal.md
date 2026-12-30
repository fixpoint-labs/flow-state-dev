# workstation-lab › coding goes to the coder you asked for

**Issue:** FIX-3351. Replaces `code-with-reaches-the-task`, whose *Code with* menu is gone.

**Outcome:** The coder a user names does the work. With none named, the teammate's preferred coder does, or the only one that can run here; with several ready and none preferred, the user is asked. A coder taken off a teammate's list never runs for it, in a conversation already open too.

**Input:** `fixtures/input.json`: two wordings of a request that names a coder, two of a second one, and two that name none, on a repository whose README has a typo in its first line. Each wording runs with the agents in two arrangements (Codex named and Claude Code preferred; then Claude Code named and Cursor preferred), so no one agent can be the answer by habit. **Held out:** the second wording and the second arrangement; no prompt or worker instruction holds a request's words.

**Signal:** `flow-state start` over a fresh repository per case, every coding agent scripted (`GOAL_HARNESS=stub`), the teammate on a real model. A real browser sets *Preferred coder* and unticks a coder in *Edit teammate*. Which coder ran is read three ways, and all must agree: the stored task's `assignee`, the harness the run's record froze (the coder flow's `harness` read), and the scripted coder's own report.

- `named`: with another coder preferred, the named one runs (`named:ran`). A second request naming the preferred one runs there (`named:then`), and the first task stays where it was (`named:first-stays`).
- `preferred`: with none named, the preferred coder runs (`preferred:ran`).
- `unclear`: all three ready, none preferred: nothing is filed (`unclear:filed-nothing`) and the turn puts all three to the user (`unclear:asked`).
- `one-ready`: none preferred and only one can run here: it runs, unasked (`one-ready:ran`).
- `taken-off`: a coder runs once (`taken-off:ran-before`), is unticked, and a request for it in the same conversation starts no coding task at all (`taken-off:no-run`), so it isn't swapped for another either.

3 runs of 3 for each wording and arrangement (`GOAL_RUNS`, default 3; `GOAL_AT_ONCE` labs at a time, default 3).

**Anti-game:** The teammate's words are never graded for who ran, nor the `assignee` alone: a task stamped for Codex that ran on Cursor fails. `unclear:asked` reads the turn's items for the three coders' names, so a turn that did nothing at all fails. The preference and the tick are read back off the stored teammate before the turn, so a form that didn't save is a broken setup, never a pass.

**Model:** real, `openai/gpt-6-luna` (Workstation's default), for the teammate. The coding agents are scripted. What the server alone decides (a filing sent straight to the board for a coder taken off, a follow-up's model) is package tests', in `packages/workforce` and `packages/harness-manager`.

**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/coding-goes-to-the-coder-you-asked-for/run.mts`. It needs `AI_GATEWAY_API_KEY` and the pages built (`pnpm --filter @flow-state-dev/workstation build`). `GOAL_LEGS=named,preferred` runs some legs.

**Controls:** on the same command, one run each.

| Control | Perturbs | Must fail |
|---|---|---|
| `main` | the code before this change, from a built checkout of it at `GOAL_MAIN_CHECKOUT` | `named:ran`: a coder named in words isn't used |
| `always-preferred` | the teammate is told its preferred coder takes every task, named or not | `named:ran` |
| `no-preference` | the teammate isn't told which coder it prefers | `preferred:ran` |
| `pick-first` | with several ready, the teammate is told to take the first | `unclear:filed-nothing` |

`main`'s checkout: clone the repository at the commit before this change, `pnpm install`, then `pnpm --filter '@flow-state-dev/workstation^...' build` and `pnpm --filter @flow-state-dev/workstation build`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-23 | FIX-3351, before its PR | openai/gpt-6-luna | PASS | `GOAL_RUNS=3`, 3 of 3 for each wording: named 12 cases, preferred 12, unclear 6, one ready 12, taken off 12 |
| 2026-12-23 | FIX-3351, before its PR | openai/gpt-6-luna | FAIL (controls, as required) | `main` and `always-preferred`: `named:ran`; `no-preference`: `preferred:ran`; `pick-first`: `unclear:filed-nothing`. One run each |
