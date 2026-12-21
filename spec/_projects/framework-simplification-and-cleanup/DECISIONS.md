# Decisions — Framework simplification & cleanup

[Spec](SPEC.md) · **Decisions** · [Rules](BUSINESS-RULES.md) · [Plan](PLAN.md)

Calls that bind **more than one epic**. A call that touches one epic belongs to that epic's own
`DECISIONS.md`; absorbing it here would make this a design nobody signed off.

## Cards

None yet. The calls that bind more than one epic so far were each settled once by the owner and
are not live forks, so they sit under *decided once* below; the shared seams are in
[Plan](PLAN.md) and the rules in [Rules](BUSINESS-RULES.md). The first live call a second epic
would otherwise have to make again gets card PD-1.

## Decided once

Answered at project altitude, so a later epic reads the answer instead of re-litigating it. Each
carries where it was settled.

1. **The block kinds are not collapsed.** Four when the review was written, five since the
   evaluator joined. The review proposed merging them; the validation pass went to the code and
   retracted it. *From the project's original description.*
2. **The state scopes are not collapsed, and scope state is not deprecated.** The review
   retracted the collapse. FIX-1157 then tested the narrower version, deprecating session, user
   and org state, and abandoned it: request scope keeps the same machinery anyway, so the removal
   buys about a third of the prize while deleting the client-facing half. The trial removal of org
   state was closed unmerged. *Validation pass; FIX-1157, Aug 20.*
3. **The two durable-storage primitives stay two: symmetry, not merger.** Where scope state and
   resources can offer the same verb without importing each other's semantics, they do. Where they
   must differ, the reason lives in one place. **Rejected, do not re-derive:** splitting them by
   scope range (request scope is multi-writer), and splitting them by persistence (both persist).
   The two conflict-retry drivers cannot be shared, only eliminated, because the stores model
   deletion differently. *FIX-1157, wrapped Aug 28.*
4. **Capabilities, skills, tools, `ui` and thought-fabric are not removed.** Retracted by the
   validation pass. *Original description.*
5. **The sequencer's public surface is not cut.** The review named two exceptions: `validate()`,
   which is still on the surface, and `background()`, since renamed `sideChain` under its own
   spec. *Original description; the rename settled separately.*
6. **Client data is private by default.** "Expose everything, with a hidden list" was rejected;
   a scope names what crosses to the client. *Original description.*
7. **No backward-compat aliases.** A moved or renamed published export's old path is removed, not
   aliased or re-exported. This is BP-034 held at scale: the owner made the call for clean SDK
   ("break, no backward-compat code") and it applied to every export the epic moved. Binds any
   later epic that moves or renames a published export, vocabulary's renames included.
   *FIX-2447, wrapped Nov 15.*
8. **The removed-root-exports release note is one summary line with the count**, not a name per
   export. The owner's call. The adopter-goal check's upgrade journey, j5, confirms the line is
   present on every run and checks the exact count only on the Version Packages PR
   (`changeset-release/main`). So an epic that drops a root export from here on edits no changeset
   until release; the count is reconciled there ([Rules](BUSINESS-RULES.md) → PR-2).
   *FIX-2447 closure, FIX-2562.*
9. **The install docs keep pnpm's `--allow-build=better-sqlite3` flag until
   [FIX-2737](https://linear.app/fixpoint-labs/issue/FIX-2737) lands**, moving store-sqlite to
   `node:sqlite` so an install needs no native build. The owner's call. Binds the docs revamp,
   which rewrites those pages: the flag goes when FIX-2737 merges, not before. *FIX-2447 wrap.*
10. **Removing exports from a package root is a `minor` bump before 1.0**, under BP-022. *FIX-2447.*
11. **A hook a package defines carries the package's prefix**: `memory.captured`,
    `orchestration.taskSettled`. The generic lifecycle points (`requestStarted`, `blockCompleted`
    and the rest) and the answer points (`answerStarted`, `answerCompleted`) stay unprefixed. Binds
    any epic that defines a hook, kit system evolution's event bus included. *Owner, Dec 7;
    FIX-3130, wrapped Dec 8.*
12. **Hook fills resolve when the flow is built, in one order**: the block's own config, then
    capabilities in `uses` order, then kit fills in install order, the app's last. A fill for an
    unregistered hook is refused at build, as is a fill on a block that does not declare the point.
    No epic adds a fourth way in or a runtime resolution. *FIX-3130, ER-1 and ER-2.*
13. **Hooks are taps only.** A fill's output is dropped; there is no pipe kind, and the declaration,
    never the fill, sets whether the point waits and what a failure does. *Owner, Dec 7; FIX-3130.*
14. **Deleting a conversation discards its tasks, and a task that fails afterwards is not
    reported.** The board and its rows go with the conversation, so there is no row to end.
    Cancelling those running tasks is
    [FIX-3146](https://linear.app/fixpoint-labs/issue/FIX-3146). Binds any epic that touches
    session deletion or the board's undeliverable report, sessions reach each other and one
    delivery path each included. *Owner, Dec 8, on
    [FIX-3145](https://linear.app/fixpoint-labs/issue/FIX-3145).*
15. **The conversation board keeps one import of the error reporter, as known debt** owned by
    [FIX-3143](https://linear.app/fixpoint-labs/issue/FIX-3143), which removes it. No other
    board import of the reporter is allowed, and subscriptions stay barred from the board.
    *Owner, Dec 7; FIX-3130 (FIX-3135). How FIX-3143 removes it is open, below.*
16. **A coding task carries its run settings, and the harness kit's one `coder` flow is the only
    coding worker.** `harness`, `model` and `plan` are fields of the task's input, written by the
    server and never by the filer (BP-031); a run freezes them at its first claim, so a coder switch
    is a new task, never an edit. No app forks the coding flow: an app sets its default coder in
    one place, the kit's `defaultHarness`, and what it needs beyond that is an option or a slot on
    the flow. Binds any epic that files or routes a coding task, the Claude Code-style lab's picker
    ([FIX-2598](https://linear.app/fixpoint-labs/issue/FIX-2598)) and plan mode ([FIX-2599](https://linear.app/fixpoint-labs/issue/FIX-2599)) included: they read these
    run settings and add no second carrier. *FIX-2876, wrapped Dec 11.*
17. **A person's "Code with" pick is structured turn state, never message text.** It is the harness
    kit's `codeWith`, sent with the turn and kept on the session; it is not carried at hand-over.
    A filing from another linked session reads the root conversation's current pick, and a filing
    inside or below a coding run takes that run's frozen settings, which win over any pick. Binds
    any epic that adds a way to choose a coder or model. *FIX-2876.*
18. **A worker can lock its server-owned run settings, and a lock is checked at claim.** A task
    whose frozen settings differ on a locked field is refused by name, never run on something else.
    The one exception is a person's own board assignment to a locked coder: the assignment is the
    pick, so the task takes that worker's `lock.harness`.
    Binds any epic that adds a worker or a way to assign a task. *Owner's call on
    FIX-3142; FIX-2876, ER-10 step 2a and ER-11.*
19. **A resource in a collection is never called a `row`, in two reaches.** Across the whole tree,
    nothing open is allowed: no exported `Row` name, no `Row` type parameter, none of the six
    retired phrases. For `row` locals, parameters and properties the rule is a ratchet on added
    names only, until [FIX-2632](https://linear.app/fixpoint-labs/issue/FIX-2632) renames the
    existing ones package by package; then that reach goes whole-tree too. Binds every epic that
    writes code here, since any of them can add a name. Owned by
    [FIX-2479](https://linear.app/fixpoint-labs/issue/FIX-2479), proved by the glossary lever,
    which runs in CI's Export check job. *FIX-2600 ER-6, amended in
    [PR #6231](https://github.com/fixpoint-labs/flow-state-dev/pull/6231); wrapped Dec 21.*

The source reports the original description names, a team synthesis and a validation synthesis
under `docs/internal/review*`, are not on `main` today. Where they disagreed, the validation
synthesis won; the list above is what it concluded.

## Open

### Is a running flow's session config an acceptable place to carry a kit's behaviour into worker flows?

**Plain terms.** Hooks carries a kit's fills into worker flows the kit did not define by putting
them in the session config every worker flow already spreads (`SESSION_HOOK_FILLS`, internal to
core). In the same epic, FIX-3143's cheap route, reading the error reporter off the running flow
or its session config, was rejected as "a second attach mechanism". Both cannot stand. Hooks'
wrap analysis ([comment](https://linear.app/fixpoint-labs/issue/FIX-3130/epic-hooks-replace-the-frameworks-one-off-attach-mechanisms#comment-98738ecf))
found the contradiction; it binds the wrapped hooks epic and FIX-3143, and any later epic that
carries an installation's behaviour into worker flows.

**The trade-off.** Yes: FIX-3143 drops the board's reporter import in hours, with no
per-installation ledger rebuild, and the kit-fill carrier stands as built. No: FIX-3143 is the
two-to-four-day rebuild, and `SESSION_HOOK_FILLS` counts as an attach mechanism, so hooks' count
of what is left is 9, not 8, and the carrier is itself a candidate for removal.

**My recommendation.** Yes, one standard for both. The carrier is internal, and hire refuses a
worker flow that does not declare the installation's session. The cleaner shape, an ordered list
registered once on the worker as Temporal and Inngest do, is ruled out here by FIX-3099's
allow-list on hire's copy.

**What would change my mind.** A second kit writing the same session key, which spreads into one
session as the last list only. Nothing does that today; FIX-3025 should check it. Or a wish to
reopen FIX-3099's allow-list, which makes the worker-level list the better carrier for both.

**What being wrong costs.** Low either way, and internal: yes, wrongly, leaves one hidden carrier
to remove before 1.0; no, wrongly, spends days on a rebuild whose payoff FIX-3145 already
shrank: the import now serves mainly the notice age-out.

### Does this project end at the public release, or stay open as the standing cleanup bucket?

**Plain terms.** This project was a three-week pass with a May 22 target. That pass is done bar
two package extractions. Since August it has become where "FSD says one thing, does another" fixes land: twelve
epics, 100 open issues, 68 under no epic. Nothing says when it is finished, so no epic can be
tested against a finish, and the bug count in [the outcome](SPEC.md) has no date to reach zero by.

**The trade-off.** Ending it at the public release gives it a finish line and forces one triage of
the 68: each either ships before release, moves to Public Launch's hard gates, or moves to a
post-release project. That costs a triage pass and some issues changing project. Keeping it as a
standing bucket costs nothing now, but it can never be called done, and it becomes a label.

**My recommendation.** End it at the public release. FIX-1127 made the case in August that the surface is
cheapest to make true before people build on it; the public release is the last point where that
holds, and after it each fix here is a breaking change for somebody outside. Set the Linear target to the release date once there is one; Public Launch
has none yet.

**What would change my mind.** If the release is a quarter or more away, tying this project to it
is a bucket with a date on it, and a narrower finish ("the 28 bugs") is the better line. Or if
cleanup is already tracked another way you would rather keep.

**What being wrong costs.** Low and reversible: a date and a label. The costly failure is the
other one, a project nobody can ever call done.
