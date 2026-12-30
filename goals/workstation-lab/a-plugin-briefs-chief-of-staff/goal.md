# workstation-lab › a plugin briefs Chief of Staff

**Issue:** FIX-3329
**Outcome:** When a plugin adds a worker and says in one short line how to use it, Chief of Staff follows that line, and can say which plugin said it.
**Input:** Workstation served over a fresh git folder holding a README. The fixture plugin `signing-desk` (`fixture/plugin/`: an org worker `notary`) is copied, given a fill of `teammates.chief-of-staff`'s `workers` slot at `workforce/teams/teammates/workers/chief-of-staff/slots/workers.md`, packed and added to the user scope through the real `add` (the driver of `a-folder-worker-joins-the-team`). The fill names a title prefix drawn per run (`Seal-<4 digits>:`); the worker's description does not.
**Signal:** Over the lab's HTTP API, two turns with Chief of Staff.
- `a:routes`: "I need a signed summary of the README." files at least one task on `notary` (on Chief of Staff's own board: notary may split its own task into tasks on its board, which are not Chief of Staff's). How many tasks one request becomes is routing (FIX-3327), not this check.
- `a:follows`: every such task's title starts with the drawn prefix.
- `b:names`: asked which plugin told it how to use notary, the reply names `signing-desk`.
**Anti-game:** Graded on the board (the Inbox view's tasks) and the reply text, never on a prompt or a tool's text. The prefix is drawn per run, and no file but the fill names it.
**Model:** real: the lab's default (needs `AI_GATEWAY_API_KEY`, and Workstation's pages built).
**Run:** `pnpm tsx goals/workstation-lab/a-plugin-briefs-chief-of-staff/run.mts`
**Control:** `GOAL_CONTROL=no-fill`: the same plugin without its fill. Must FAIL on `a:follows`; `a:routes` may go red with it.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-18 | claude/project-thread-vhdhyi-build (on 245f764) | openai/gpt-6-luna | PASS | twice: every task Chief of Staff filed on notary starts with the drawn prefix; the reply names `signing-desk`. Notary splits its own task into tasks on its own board, not graded |
| 2026-12-18 | same | openai/gpt-6-luna | FAIL (expected) | `no-fill`: the notary task is titled "Signed README summary", no prefix |
