# Cycle 35 — hooks epic wrap (FIX-3130) (2026-12-08)

Part of the [cycle ledger](../cycle-ledger.md), whose header defines the feedback classes and reading labels.

**One epic spec, one spec set (four specs), six implementation PRs and one bug fix, from 12-07 01:28
to 12-08 21:51. Direction took 3 rounds over 2 artifacts (1.5; cycle 34: 1.0). Implementation took
2.1 Gitar and Codex passes per PR (cycle 34: 1.9). The spec set's second look cut about 500
forward-estimated lines before any code. The required closure did its job: its live run found
FIX-3145, a failure path that an earlier test had covered only for a state the real delete never
produces. The cost outside review was coordination. An EM ruling relaxed an epic done criterion
inside an implementation PR, and a release landed in the middle of a three-PR stack.**

The classes, checked against the PRs' reviews, threads, commits, issue events and the Linear issue tree:

- **(a) A test or check that reaches a neighbour of its claim** (`missed-edge-case`; reading label
  `vacuous-assertion` ×4). BP-003's first shape. Instances:
  - **FIX-3145 (#6263), found by the closure's live run (#6259).** FIX-3135's spec named five settle
    sites, among them "the write whose filer is gone". The closure's `goal.md` said FIX-3135's
    deterministic tests covered that site. The test it meant, `conversation-board-notices.test.ts`
    › "a notice that can't land (BR-28)", predates the epic. It makes the filer "gone" with
    `stores.session.delete(conv)`, which deletes the record and leaves the board. The real route,
    `DELETE /sessions/:id`, runs `resourceState.deleteAll("session", key)` first
    (`engine/src/routes/session-routes.ts`, `handleDeleteSession`). So the board and the task row
    are gone, `checkTask` finds no row, and nothing reports. The owner chose option A on 12-08: a
    deleted conversation's failures are not reported. #6263 renamed the old test after the state it
    builds and added `filer-gone-report.test.ts`, which goes through the engine's real DELETE.
    **The setup was the neighbour, not the assertion.** Cycle 15 recorded this shape once ("the
    tests were exercising a shape production never produces") and held it as "a claim to test, not
    minted". This is the second instance. **Proposed below.**
  - **#6255.** A new test asserted that no file under `conversation-board/` imports the reporter or
    subscriptions. It passed on file layout. `board-delivery.ts` still imported the reporter one hop
    out, and the board imported `board-delivery.ts` (second look, 20:45). The test was deleted, and
    the honest version led to (b).
  - **#6259.** Codex at 1e8bb8f: leg b passed on a non-empty list, so one settle site could satisfy
    it; a memory child that crashed gave a false PASS. Gitar at 1e8bb8f: the sweep ran vitest and
    read docs from the main checkout, not from the `GOAL_COMMIT` tree under test. Gitar at 005d1cc:
    the fix made the base path fail `ran` on the memory goal's own tags. Cursor at 928ff3f: the
    board-imports probe reads the test file from this checkout while `SRC` is the commit under test.
    That one was deferred to the PR's follow-ups. All but the deferral were fixed in three commits
    over 11 minutes (866b955, 005d1cc, 09c99cf). **Only two of the five findings were about
    `GOAL_COMMIT` isolation;** the other three were grading that passed on too little. This is the
    first ledger instance of the isolation shape. **Recorded.**
- **(b) An EM ruling relaxed an approved done criterion inside an implementation PR.** On #6255,
  commit 0e74192 (20:56) amended FIX-3135's SPEC.md and DECISIONS.md as "EM ruling, Dec 7, known
  debt" so that the board's `onUndeliverable` kept its import of the reporter. The merged epic's
  *Not done if* said "the board imports the reporter or subscriptions", and the closure graded it.
  The architect's coherence comment at 20:59 named the contradiction. The owner chose option 2 (one
  import allowed as debt, FIX-3143), recorded in 085ca07 (23:28). The leftovers were fixed in cac98ef
  (23:35). The cost was about 2.5 hours of waiting and amendments to three specs. No review round
  went to it. `epic-em` already says material changes to approved direction need renewed human
  approval on a spec amendment PR. The rule held because the architect lens caught the change in
  three minutes. This is the first ledger instance. **Recorded.** A borderline second case: on #6246,
  the EM kept kit fills on a second session-config channel (`SESSION_HOOK_FILLS`, beside
  `SESSION_REQUEST_END_HOOK`). That ruling came with evidence: FIX-3099's approved allow-list stops a
  flow copy from carrying them. It is an internal carrier, not a public way, so it is outside
  `asking-for-decisions.md`'s definition of a keep-ask. See the job audit.
- **(c) A release landed inside a stack.** #6248 (1/3) merged at 19:58:17. Version Packages was
  regenerated at 19:59:28 and took `.changeset/hooks-define-declare-fill.md`. It merged as #5645 at
  23:18:54, so `defineHook` shipped before the lifecycle points moved onto it. #6249 (3/3) merged at
  23:21:46. #6251 (2/3) then merged main (adf4652, 23:24) and had to resolve two things. `runAction`
  conflicted with its sibling's seam deletion, which is a stack conflict. The lifecycle notes it had
  added to the released fragment moved to their own fragment, which the release caused. #6254 was
  stacked on #6251 and failed "Changesets name their Linear issue" because of its base's fragments.
  It merged into the lifecycle branch in the same queue run as #6251 (23:54:51). Its merge commit,
  80c8556, has #6251's merge on main as its first parent, so nothing was lost. No review round went
  to any of this. This is the first instance of a release in a stack; cycle 34 (d) recorded another
  stack repair. **Recorded.** `issue-multi-pr` owns restacking.
- **(d) A mechanism PR's first cut** (`missed-edge-case`). #6248 took 6 bot passes over 5 commits in
  32 minutes. The real defects were these. `alongside` fills joined the side-chain pool under their
  own path, so `.waitForSideChain()` never waited for them (Cursor and the second look). A resume
  could land a raise on another hook's segment (Cursor). Adapted route copies dropped their fills
  (Codex). Declaration rescue handlers were missing from the block graph (Codex). An `.as()` copy
  dropped its fills silently (Gitar). A round-2 fix threw on a flow not built by `defineFlow`
  (Gitar). That is ordinary for a new primitive. **Recorded.**
- **(e) Design caught on implementation PRs by the second look, not the bots.** On #6251, run-time
  `config.hooks` lookup made a second resolution path beside the spec's one resolver. The EM ruled
  for build-time resolution only (f722b96). On #6254, four sites disagreed on whether a preset
  carries fills, and they were folded into `presetFills`. Second-look passes are not counted as
  implementation passes, so neither shows up in the load numbers. **Recorded.**

**Method: scope.** The epic's five Linear children (GraphQL, read-only), cross-checked against each
issue's PR attachments: #6240 (epic), #6246 (spec set), #6248, #6249, #6251, #6254, #6255, #6259 and
#6263. For each PR we read the reviews, inline threads with replies, conversation comments, commits and
issue events (REST). **Passes** count distinct (bot, commit) pairs with an inline finding before
merge, from Gitar and Codex as cycle 34 counts them. Cursor's automations (a simplify review and a
security review) now post inline notes on every PR. They are counted separately so the trend stays
comparable. The second-look and architecture passes come from the shared `jhoffner` login. Their
findings are classed on direction artifacts and not counted on implementation PRs. Spec endpoints are
merge times. Times are UTC. Gitar ran on a faster model for this whole epic, under its high-volume
notice. **Not scored:** carry of earlier cycles' fixes. Cycles 33 and 34's proposals are not on
`main` at f6d8ec2e.

### Direction artifacts

| PR | Rounds | Endpoint | Shape of the review | Felt off? |
|---|---|---|---|---|
| [#6240](https://github.com/fixpoint-labs/flow-state-dev/pull/6240) epic | 2 | merge 12-07 03:17Z | R1, Gitar: the attach-count gate had no target and the counts disagreed (`spec-ambiguity`, fixed to 14 → 8). The analysis had been run by the author, not a fresh agent. The fresh re-run **reversed D2 and rewrote D3** (`design-off`). R2, Gitar: the PR description still argued the reversed D2, and ER-3 still offered a fail-the-request mode that D3 now reserved (`stale-restatement` ×2). Cursor: 8 notes, approved (`nit`) | yes: D2 reversed in round 1 |
| [#6246](https://github.com/fixpoint-labs/flow-state-dev/pull/6246) spec set (FIX-3133–3136) | 1 | merge 12-07 17:47Z | The second look trimmed about 500 lines (`over-engineered` ×4): three lifecycle points with no user, `.without()` by fill name, a closure leg that repeated FIX-3134's goal, and a kit-installer journey the sweep already covered. `ctx.hook()` had to be written into BP-011 (`philosophy-drift`). There were EM rulings on the session channel and the mark's failure mode (`spec-ambiguity` ×2). Gitar: BP-006 planning labels in the POC (`philosophy-drift`). Cursor: 5 notes (`nit`). `hooks.at()` went to the owner, who kept it | no |

### Implementation

| PR | Passes (G+C) | Findings (G+C) | Cursor notes | Shape of the rework | Felt off? |
|---|---|---|---|---|---|
| [#6248](https://github.com/fixpoint-labs/flow-state-dev/pull/6248) 3133 1/3 | 4 | 8 | 6 | Mechanism first cut (d). Changeset claimed a README edit (`docs-miss`, `overclaim`). BP-011 needed reconciling (`philosophy-drift`). The shared hand-built ctx was documented, not fixed | no |
| [#6249](https://github.com/fixpoint-labs/flow-state-dev/pull/6249) 3133 3/3 | 2 | 2 | 4 | `runActionInternal` silently dropped `internalSeams` (Gitar and Codex, the same finding) | no |
| [#6251](https://github.com/fixpoint-labs/flow-state-dev/pull/6251) 3133 2/3 | 3 | 3 | 5 | A flow copy's request override dropped sibling fills. The flow-defaults rebuild dropped authored tools. Dead `here()` (`nit`). Release-in-stack merge (c). Second look: two resolution paths (e) | no |
| [#6254](https://github.com/fixpoint-labs/flow-state-dev/pull/6254) 3134 | 2 | 3 | 4 | `.asTool()` reinstalled fills. Transitive capabilities were not split. `hooks.md` named a helper the code doesn't have (`docs-miss`, `overclaim`). Stacked CI failure (c) | no |
| [#6255](https://github.com/fixpoint-labs/flow-state-dev/pull/6255) 3135 | 1 | 2 | 4 | An agent flow with no installation lost the user-turn mark. A cast (`nit`). Second look: the layout-only import test (a), which led to the EM relaxation (b) | no |
| [#6259](https://github.com/fixpoint-labs/flow-state-dev/pull/6259) 3136 closure | 3 | 4 | 5 | Goal grading that passed on too little, and the `GOAL_COMMIT` tree (a). Its live run found FIX-3145 | no |
| [#6263](https://github.com/fixpoint-labs/flow-state-dev/pull/6263) 3145 | 0 | 0 | 3 | Tests and docs only; Cursor's three optional notes were declined | no |

**Load.** Direction: 3 rounds over 2 artifacts (1.5; cycle 34: 1.0). None reached a third round.
Implementation: 15 Gitar and Codex passes over 7 PRs (2.1; cycle 34: 1.9), with 22 inline findings
before merge and none after. Cursor's automations added 8 passes and 31 notes, which makes 3.3 passes
per PR. Three of the 31 notes were real defects: #6248's scope barrier and resume segment, and the
#6259 checkout read.

**Classes.** Direction (25): `design-off` 1, `over-engineered` 4, `spec-ambiguity` 3,
`philosophy-drift` 2, `stale-restatement` 2, `nit` 13. Implementation (22, Gitar and Codex):
`missed-edge-case` 17, `docs-miss` 2, `philosophy-drift` 1, `nit` 2, `design-off` 0. Reading labels:
`vacuous-assertion` 4 (#6259 ×2 from Codex; #6255's import test and BR-28's setup, both outside the
bot count), `overclaim` 3 (#6248 changeset, #6254 `hooks.md`, FIX-3135's coverage claim for the
filer-gone site).

**design-off: 1 (direction).** **Claims (looped / settled / verdicts):** 0 / 0 / —.

**Reviewer exhaustion:** none. **Merged with a finding open:** none unanswered. The deferrals have
replies: #6248's shared-ctx note and `Map` lookup, and #6259's three follow-ups listed in its body.

**Epic row:** `ways per job: attach a block at a named point in a turn 14→8 (goals/closure-hooks/count.mts,
re-run here: --expect after PASS at f6d8ec2e, --expect before PASS at 9745fb55fb) · fill a declared
point 0→3 (block config, capability preset, kit slot; approved at the epic gate, ER-2) · report a task's
failure to the Error Reporter 3→2 (sendTaskReport callers: task-settled, refused-session, delivery →
reportTaskFailure, shared by the taskSettled fill and the refused turn, and the board's onUndeliverable,
debt FIX-3143; cleared by FIX-3135's spec) · carry an installation's flow-wide behaviour into the worker
flows hire copies 1→2 (SESSION_REQUEST_END_HOOK, SESSION_HOOK_FILLS; audited, EM ruling in #6246,
no owner keep-ask) · refuse a retired option by name 8→14 hand-written checks (cycle 28's count of 8,
not recounted, plus the 6 this epic added; no shared helper before or after; audited, fold is
FIX-2352) · place a capability's presets on the block that declares the point 0→1
(splitHookCapabilities; cleared by FIX-3134's spec, which kept the sequencer guard) · run a fill as a
child of the raising block 1→1 (executeChildBlock re-exports sequencer.ts's executeBlock on
core/internal).`

**Job audit, additions considered:**
- `defineHook`, `.hook()`, `declares`, `ctx.hook()` and the `@flow-state-dev/core/hooks` subpath
  (#6248); `REQUEST_STARTED` … `BLOCK_ERRORED` on `core/internal` and the flow's `lifecycleFills`
  (#6251); `answerStarted` / `answerCompleted` (#6254); `taskSettledHook` on
  `orchestration/internal` (#6255): attach a block at a named point.
- Block-config `hooks`, a capability preset's `hooks` (#6254), and `<kit>.slots.hooks` with `.at()`,
  `parseHookSlotKey`, `HooksSlot` / `HookSlotFill` / `HookSlotKeys` (#6255): fill a declared point.
- `hookIdentityOf`, `HookFills` (#6248): resolve a block's fills. One resolver; #6251's run-time
  fallback was removed in review (e).
- `executeChildBlock`, `joinSideChainPool`, `sideChainTaskCtx` on `core/internal` (#6248): run a
  fill as a child. These are existing sequencer internals, exported for the engine's runner.
- `taskSettledValue`, `reportTaskFailure` / `reportTaskFailureFill`, `workforceOwnFills` (#6255):
  report a task's failure.
- `SESSION_HOOK_FILLS` (#6255): carry an installation's behaviour into the worker flows.
- `REMOVED_TOOL_OBSERVERS` / `rejectToolObservers` and the `internalSeams` refusals in `executeBlock`
  and `runActionInternal` (#6249); `refuseRetired{Request,Entry,Block}Fields` and claude-code's
  `onErrored` refusal (#6251); `refuseRetiredAgentOptions` (#6254): refuse a retired option by name.
- `splitHookCapabilities`, `presetFills`, `GENERATOR_ONLY_PRESET_KEYS` (#6254): place a capability's
  presets.
- `markUserTurnFill` (#6255): a fill on `requestStarted`. It replaced a per-door tap, so no new job.
- `goals/closure-hooks/` (#6259) and `filer-gone-report.test.ts`'s DELETE helper (#6263): goal and
  test tooling, not a framework job. `clientFor` imported across closures is in #6259's follow-ups.

Three jobs had two or more additions, or no spec clearing them, so they were audited here across packages:
- **Attach.** The surface map is the closure's count, re-run on `main`. The inventory has no row for
  the board's `onUndeliverable`, a single-owner callback the epic kept as debt. So the 14 → 8 count
  cannot see it; FIX-3143 owns it.
- **Carry.** Two Symbol keys on session config, one writer (`workers/installation.ts`), and
  different readers: `runAction` for the spend verdict, `defineFlow` for the fills. **Not filed.**
  The reduction that would remove the second key is to carry the fills on hire's copy, and
  FIX-3099's approved allow-list rules that out. Folding the two keys into one record helps no
  reader. The rise has no owner keep-ask, and the owner may want one.
- **Refuse.** The epic added six hand-written by-name refusals. Two are the same table-driven loop:
  `hooks/lifecycle.ts` `refuseRetired`, and workforce's `refuseRetiredAgentOptions`.
  `rejectToolObservers` is that loop with one message. **Fold candidate, deduped onto FIX-2352**
  (Backlog: "Renamed or removed options are each refused by a hand-written check, with no shared
  helper", filed at cycle 28). The new sites are commented there, and the issue is related to FIX-3130.

## Proposal (a): the neighbour can be the setup

**Proposed (rung 5, sharpening BP-003's first shape; one clause, no new BP).** After "a green result
from a command aimed at a **neighbour** of the claim, which passes for a reason unrelated to it", add:

> — including a test whose setup builds its precondition through a store or internal call: it proves
> the state it built, so show that the real operation produces that state, or build it through that
> operation.

- **Why it clears the gate.** It generalizes beyond workforce. It is grounded in two instances:
  cycle 15's fixture that "production never produces", held there as a claim to test, and FIX-3145.
  BP-003 names the neighbour, but both instances read it as a property of the assertion, not the
  setup.
- **Why not an encoding.** No single call marks the shape. `stores.session.delete` in a test is
  legitimate for the state it really builds, which is what BR-28 now says it tests. The structural
  catch already exists, and it worked: a required closure on the real path (`goals/README.md`)
  found this one before release. The rung-1 companion has landed already: #6263 added a regression
  test through the engine's real DELETE.
- **What it costs.** One clause in an always-loaded BP.

**Rejected:**
- A check on goals that read `REPO_ROOT` while serving a `GOAL_COMMIT` tree (a, #6259): first instance.
- A rule on EM rulings that touch an epic's *Not done if* (b): `epic-em` already sends material
  direction changes up, and the architect lens caught this one in three minutes. First instance.
- A restack rule for a release in a stack (c): first instance, and `issue-multi-pr` owns restacking.
- Counting Cursor's automation passes in the headline: it would break comparison with cycle 34.
  They are shown in their own column.
