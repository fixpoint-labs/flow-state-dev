---
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/teammates": minor
---

No coding agent runs unless someone chose it (FIX-3258).

- **A coding filing with no agent chosen is refused, and nothing is filed.** The agent a filing takes is the conversation's *Code with* pick, then the harness kit's `defaultHarness`, then the worker's own `harness:`. With none of them, the filing is refused as `harness_unchosen`, asking for a pick in *Code with* and naming each ready agent, such as `Claude Code (claude-code) is ready here`; with none ready, it names what to run for each. Readiness never picks one. After a pick, the conversation's filings take it with no question. A chosen agent that isn't ready is still refused with what to run, never swapped.
- **A worker's own `harness:` is now written on a task filed for it** when no pick or `defaultHarness` names one, instead of being read at its first claim.
- **The coordinator's readiness context** says, with nothing chosen, that no coding agent is chosen, names the ready ones, and says to ask for a pick before filing.
- **The `readiness` view** takes an optional `sessionId`, and each row gains `chosen`: true for the agent a filing takes now (that conversation's pick, else `defaultHarness`); none while nothing is chosen. `harnessReadinessView` takes a `defaultHarness` option for it.
- **Teammates has no implicit coding agent.** The `harness` setting no longer defaults to Cursor: unset, each conversation picks its agent in *Code with* once. The composer says no agent is chosen and offers the ready ones; the picker, the context strip and the readiness list mark the readiness view's `chosen` row, never a copy of their own. The `lab-context` view drops `harness`, and Settings shows the unset choice as *None: each conversation picks one in Code with*.

Docs: the Teammates install and settings pages say a coding agent is picked once per conversation unless `harness` is set; the Teammates README's settings table drops the Cursor default; the harness-manager README's `defaultHarness` entry, the readiness view's `sessionId` and `chosen`, and the `harness_unchosen` refusal.
