---
"@flow-state-dev/workstreams": minor
---

New package: a workstream is config of blocks, done only when a judge says so, and anyone in the organization reads where it stands (FIX-3308, FIX-3309).

- **`defineWorkstream({ name, milestones })`** checks a workstream before anything runs. Each milestone names an `act` block and a `judge` block, and `verdicts` maps what the judge returns to `"next"`, `"done"` or `{ to, maxRounds }`; `wait` and `ask` are built in. A loop with no `maxRounds`, a last milestone with no judge, a move to an unknown milestone, or a judge whose `verdict` isn't a `z.enum` of its verdicts is refused, every mistake named.
- **`workstreams({ workstreams: [config] })`** is a kit: one `workstream` flow runs every workstream given, a turn of routers picking each milestone's blocks. Its actions are `event`, `step`, `end` (not done, with a reason) and `finish`, refused unless the turn ends it. Past a loop's `maxRounds`, or on a judge's `ask`, it stops for the person (`suspendForUser`, kind `input`); their answer is the verdict and may pass the cap, and an event that arrives meanwhile is judged after it.
- **`openWorkstream(ctx, { workstream, key, title, input })`** opens one by key from a block of the app's own flow: one workstream per key per opening session, live when the call returns, and a repeat open runs nothing.
- **The progress entry**, `workstream-progress/[owner]/[session]`, org-scoped: its milestone, history, the question it waits on and how it ended, published after each turn and before each stop. Any flow and the browser's resource route read it; only its owner writes it.

- **The root also carries** the block contracts an `act` or `judge` is written to (`milestoneInputSchema`, `actOutputSchema`, `judgementSchema`), the turn's shapes (`workstreamEventSchema`, `workstreamViewSchema`), the flow's kind `WORKSTREAM_FLOW`, `workstreamDispatchKey(workstream, key)`, and the entry's `workstreamProgress`, `workstreamProgressSchema`, `progressKey(userId, sessionId)`, `WORKSTREAM_PROGRESS_PATTERN` and `PROGRESS_HISTORY_KEPT` (the history lines an entry and its session keep), each with its type: `MilestoneInput`, `Judgement`, `WorkstreamEvent`, `WorkstreamView`, `WorkstreamProgress`, `WorkstreamStatus`, and the kit's `WorkstreamFlowOptions`.

Docs: apps/docs/docs/build/workstreams.md (new: a workstream as config of blocks, open by key, the entry and who can write it) and packages/workstreams/README.md (the exports above).
