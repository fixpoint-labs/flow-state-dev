# @flow-state-dev/workstreams

## 0.1.1

### Patch Changes

- Updated dependencies [d68c099]
- Updated dependencies [141389c]
  - @flow-state-dev/core@0.9.0

## 0.1.0

### Minor Changes

- ba85a12: Every pull request a coding task opens can be reviewed to its merge by one workstream (FIX-3315).

  - **`pullRequestWorkstream({ review, github })`** (workforce) is a workstream of three milestones: `reviewed` (your `review` act reviews the current head), `checksGreen` (the head's required checks, as a whole, each a check run or a commit status) and `merged`. A push goes back to `reviewed`, three rounds at most; then the user picks one more round or stop, with a note. A close unmerged ends it. Its judges read GitHub as the user; an event only says when to look again.
  - **`followPullRequest({ workstream })`** opens it, by key, in the session that recorded the pull request, for a run that works a task, with its own follow of reviews, checks, pushes and the close from any sender. The task's own follow is unchanged. The workstream steers the task only at the cap and with the user's answer. A failed or cancelled task's workstream ends not done.
  - **`workstreamMessages(installation)`** is the workstreams kit's `onMessageReceived` for a Workforce app; `githubTrustedReviewers().follow(github, { workstream })` passes it through.
  - **`pullRequestWorkstreamKit({ review, github, installation })`** is the workstream with the workstreams kit that serves it, for a host: install `kit` after the workforce kit and pass `workstream` to the follow.
  - **GitHub events:** a pushed pull request is a `push` event, from the webhook's `synchronize` and from the poll (once per head).
  - **Workstreams:** a verdict may move to `"end"` (ended, not done); a milestone's `answers` lists what the user may answer; `onQuestion` and `onAnswer` are told each question and answer; `end` while the user is asked takes the question out of the Inbox.
  - **Teammates:** `pullRequestReview` on the host turns the workstream on.

  Docs: apps/docs/docs/build/workstreams.md (a section, "Reviewing every pull request"); packages/workforce/README.md (the Pull Request workstream's exports)

- aa5dd04: New package: a workstream is config of blocks, done only when a judge says so, and anyone in the organization reads where it stands (FIX-3308, FIX-3309).

  - **`defineWorkstream({ name, milestones })`** checks a workstream before anything runs. Each milestone names an `act` block and a `judge` block, and `verdicts` maps what the judge returns to `"next"`, `"done"` or `{ to, maxRounds }`; `wait` and `ask` are built in. A loop with no `maxRounds`, a last milestone with no judge, a move to an unknown milestone, or a judge whose `verdict` isn't a `z.enum` of its verdicts is refused, every mistake named.
  - **`workstreams({ workstreams: [config] })`** is a kit: one `workstream` flow runs every workstream given, a turn of routers picking each milestone's blocks. Its actions are `event`, `step`, `end` (not done, with a reason) and `finish`, refused unless the turn ends it. Past a loop's `maxRounds`, or on a judge's `ask`, it stops for the person (`suspendForUser`, kind `input`); their answer is the verdict and may pass the cap, and an event that arrives meanwhile is judged after it.
  - **`openWorkstream(ctx, { workstream, key, title, input })`** opens one by key from a block of the app's own flow: one workstream per key per opening session, live when the call returns, and a repeat open runs nothing.
  - **The progress entry**, `workstream-progress/[owner]/[session]`, org-scoped: its milestone, history, the question it waits on and how it ended, published after each turn and before each stop. Any flow and the browser's resource route read it; only its owner writes it.

  - **The root also carries** the block contracts an `act` or `judge` is written to (`milestoneInputSchema`, `actOutputSchema`, `judgementSchema`), the turn's shapes (`workstreamEventSchema`, `workstreamViewSchema`), the flow's kind `WORKSTREAM_FLOW`, `workstreamDispatchKey(workstream, key)`, and the entry's `workstreamProgress`, `workstreamProgressSchema`, `progressKey(userId, sessionId)`, `WORKSTREAM_PROGRESS_PATTERN` and `PROGRESS_HISTORY_KEPT` (the history lines an entry and its session keep), each with its type: `MilestoneInput`, `Judgement`, `WorkstreamEvent`, `WorkstreamView`, `WorkstreamProgress`, `WorkstreamStatus`, and the kit's `WorkstreamFlowOptions`.

  Docs: apps/docs/docs/build/workstreams.md (new: a workstream as config of blocks, open by key, the entry and who can write it) and packages/workstreams/README.md (the exports above).

- f7436fd: Roll up many workstreams at once, and see which went quiet (FIX-3343).

  - **`rollupWorkstreams(entries, { now?, quietAfterMs? })`** takes progress entries you already read (one prefix read, or the browser's resource route) and returns how many are open, done and ended, how many wait on a person, how many open ones sit at each milestone, and the open ones with no update for `quietAfterMs` (default `QUIET_AFTER_MS`, seven days), oldest first. A done or ended workstream is never quiet. It reads no store, so it gives the same answer on the server and in a browser.
  - **The root also carries** its types: `RollupEntry` (the entry fields the rollup reads), `RollupOptions` and `WorkstreamRollup`.
  - **The progress entry now carries `updatedAt`**, an ISO timestamp set each time the workstream's entry changes; a turn that changes nothing, such as a repeat open, leaves it as it was.

  Docs: apps/docs/docs/build/workstreams.md, packages/workstreams/README.md

### Patch Changes

- Updated dependencies [822a0c6]
- Updated dependencies [d9c3ded]
- Updated dependencies [858493a]
- Updated dependencies [43e34a2]
- Updated dependencies [9576300]
- Updated dependencies [f2a5353]
- Updated dependencies [0352b81]
- Updated dependencies [0b8c802]
- Updated dependencies [ebbfe5f]
- Updated dependencies [cf0bc25]
- Updated dependencies [cbd536e]
- Updated dependencies [ec17d9d]
- Updated dependencies [95895e4]
- Updated dependencies [ae65366]
- Updated dependencies [bc0c1a9]
- Updated dependencies
- Updated dependencies [b184af8]
- Updated dependencies [0a38494]
- Updated dependencies [e3bdb68]
- Updated dependencies [2b83ae3]
- Updated dependencies [08e5a3f]
- Updated dependencies [a382ce4]
- Updated dependencies [b63162a]
- Updated dependencies [45e409f]
- Updated dependencies [0fbd956]
- Updated dependencies [1768743]
- Updated dependencies [6488ec2]
  - @flow-state-dev/core@0.8.0
