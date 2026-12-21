# Plan — Framework simplification & cleanup

[Spec](SPEC.md) · [Decisions](DECISIONS.md) · [Rules](BUSINESS-RULES.md) · **Plan**

Sequencing, not building. What order the epics run in, what each hands the next, and what is
deliberately not next. Each epic's own plan owns its checks.

![The arc: twenty-one epic lanes from Aug 10 to Dec 21. Declared surface, FIX-1127, ran inside one day, Aug 12, and is done. Durable storage, FIX-1157, ran Aug 13 to Aug 28 and is done. Verified identity, FIX-1503, had its direction approved on Sep 22 and its bar runs to the now line with its one child not started. Keeping flows alive, FIX-1637, had its direction approved on Sep 29 and its bar runs to the now line with four of eight children done. One owner per fact, FIX-2036, filed Oct 15, and durable agents, FIX-2171, filed Oct 24, have no bar: both are in Backlog, though three and two of their children are done. Mechanism sweep, FIX-2316, ran Oct 30 to Oct 31 and is done. Clean SDK, FIX-2447, had its direction approved Nov 5 and wrapped Nov 15. Vocabulary, FIX-2600, had its direction approved Nov 7 and its bar closes Dec 21, when its closure passed with every child done. Feature kits, FIX-2618, had its direction approved Nov 9 and wrapped Dec 6 with 24 of 26 done and two canceled. Kit reads in the apps, FIX-2683, and docs revamp, FIX-2696, had their direction approved Nov 17 and Nov 12 and both wrapped Nov 27 with every child done. Context management, FIX-2688, and runtime trust boundaries, FIX-2689, both filed Nov 11, have no bar: two of seven and one of three of their children are done. Showcase kits, FIX-2813, filed Nov 18, has no bar though three of its four children have implementation PRs open. Kit system evolution, FIX-2874, filed Nov 22, has no bar: it is open thinking. Coder selection, FIX-2876, had its direction approved Nov 23 and wrapped Dec 11 with all nine children done. Sessions reach each other, FIX-2941, had its direction approved Nov 25 and runs to the now line with five of nine done. One delivery path each, FIX-2965, filed Nov 28, and apps test their own code, FIX-3080, filed Dec 2, have no bar: both have children filed and none started. Hooks, FIX-3130, filed Dec 7, had its direction approved Dec 7 and wrapped Dec 8 with all five children done. The now line is Dec 21.](figures/arc.svg)

Two short closed bars in August, two long live ones since late September, then seventeen epics
filed in under eight weeks. Eight of those have closed a bar: mechanism sweep inside two days,
clean SDK ten days from direction to wrap, kit reads in the apps and the docs revamp together on
Nov 27, feature kits on Dec 6, hooks on Dec 8, two days from filing to wrap, coder selection on
Dec 11, and vocabulary on Dec 21, when its closure passed: its children were done by Nov 27, and
the closure waited on the vocabulary checks running in CI. Verified identity's bar is still
direction only, thirteen weeks on. Four epics in Backlog or Todo have children landing with no
approved direction above them, and showcase kits has implementation PRs open the same way. Kit
system evolution has no bar: it is open thinking. Sessions reach each other had direction within
a day of filing and its closure is in flight. One delivery path each and apps test their own code
have children filed and none started.

## What each epic consumes and releases

| Epic | Consumes | Releases |
|---|---|---|
| **declared surface** · FIX-1127 | A verification pass over this project's then 29 open issues, which closed 12 as shipped or superseded | **Released Aug 12:** a getting-started path that runs, flow options that are honoured or refused, declarations that stay on their block. Eight follow-ups filed |
| **durable storage** · FIX-1157 | Both storage primitives and their two conflict-retry drivers | **Released Aug 28:** increment and append on resources, one mutation contract, a delete that stays deleted; the write contract given one home in the docs. Decided once 2 and 3 |
| **verified identity** · FIX-1503 | Principal-owned org identity, already done outside any epic | A host-proof token mint, `/api/flows` verified by default, the two open reads closed, every HTTP consumer cut over, proved by the pentest Lab. **Not** login |
| **keeping flows alive** · FIX-1637 | The existing webhook, schedule and dispatch docs; Public Launch's queue-host session fence, pointed to and not moved | One guide, one glossary, one config matrix. **Not** a runtime change and **not** a new product noun |
| **clean SDK** · FIX-2447 | A review of what the Oct 16–31 window put on the public surface; every package root | **Released Nov 15:** curated package roots with no aliases, the adopter-goal check on installed tarballs passing on main `4d97cdc9a` with one expected-fail cell, `first-hour.quickstart`. Decided once 7 to 10, and PR-2. **Not** released: the quick start passing, 31 old `stores` lines, j5 in CI, all handed to [FIX-2739](https://linear.app/fixpoint-labs/issue/FIX-2739) |
| **hooks** · FIX-3130 | The fourteen attach mechanisms in its inventory, memory capture, the board's failure report, the user-turn mark and the routine seed among the jobs riding them | **Released Dec 8:** `defineHook`, points any block declares, fills from block config, a capability or a kit, resolved at build. Seven mechanisms out and hooks in: eight left, proved by the closure. Decided once 11 to 15. **Not** released: removing the board's reporter import, [FIX-3143](https://linear.app/fixpoint-labs/issue/FIX-3143), whose route waits on the carrier question ([Decisions](DECISIONS.md) → Open) |
| **vocabulary** · FIX-2600 | Each vocabulary check's own word list, the dispatcher leftovers, and the owner's Nov 6 call retiring `row` and `item` for a resource in a collection | **Released Dec 21:** one glossary every vocabulary check and skill reads, reaching `packages/`, `docs/contributing/` and `.agents/`, with the lever proof running in CI's Export check job; the resource rule in two reaches. Decided once 19. The closure's stored-hold leg was dropped, since FIX-2833 removed the `kind:"row"` hold read (BP-034). **Not** released: the local `row` renames, [FIX-2632](https://linear.app/fixpoint-labs/issue/FIX-2632) |
| **coder selection** · FIX-2876 | Eleven places that picked a coder, the Teammates and Shift Manager coding flows, and a pick that travelled as message text | **Released Dec 11:** one `coder` flow, run settings on the task, a structured "Code with" pick, a lock on a worker, closure clean on main. Decided once 16 to 18. **Not** released: four follow-ups in Backlog, [FIX-3192](https://linear.app/fixpoint-labs/issue/FIX-3192) to [FIX-3195](https://linear.app/fixpoint-labs/issue/FIX-3195) (a shared host for the goals, one statement of the resolution order, one check of a task's project, one task-input schema) |

## Coordination seams

- **Verified identity → keeping flows alive: one set of host-mount pages.** The config matrix
  teaches how a host is mounted for webhooks, cron and event ingress; the identity cutover changes
  how an HTTP caller proves who it is. Whichever lands second reads the other's pages, and
  [PR-1](BUSINESS-RULES.md) holds both. If the guide ships first, the cutover's docs sweep must
  include it.
- **Clean SDK → docs revamp: three leftovers in one issue.** [FIX-2739](https://linear.app/fixpoint-labs/issue/FIX-2739),
  owned by FIX-2696, flips `first-hour.quickstart` to pass once the rewritten quick start uses the
  `flows` list form, removes the 31 old `stores` lines, and folds j5 into the CI checks after
  release. The revamp also inherits decided once 8 and 9: one summary line for removed exports,
  and the install flag until FIX-2737.
- **Feature kits → kit reads in the apps.** FIX-2683 deletes the Teammates and Shift Manager read
  models only once FIX-2618's views, reads by scope, notice ids and kits have shipped.
- **Keeping flows alive → Public Launch: a pointer, not a dependency.** The guide documents the
  queue-host fence on delivering into an existing session honestly and links the fix in the hard
  gates epic. It never waits on that fix and never absorbs it.
- **Hooks → issues under no epic: four follow-ups.** [FIX-3143](https://linear.app/fixpoint-labs/issue/FIX-3143)
  removes the board's reporter import, its route waiting on the carrier question
  ([Decisions](DECISIONS.md) → Open). [FIX-3146](https://linear.app/fixpoint-labs/issue/FIX-3146)
  cancels a deleted conversation's running tasks (decided once 14).
  [FIX-3144](https://linear.app/fixpoint-labs/issue/FIX-3144) gives the devteam EM the
  `listDelegates` tool its prompt names. [FIX-2352](https://linear.app/fixpoint-labs/issue/FIX-2352),
  in Orchestration Primitives, folds the hand-written refusals of retired options, which hooks took
  from 8 to 14. Lessons merged in [PR #6264](https://github.com/fixpoint-labs/flow-state-dev/pull/6264).
- **Vocabulary → issues under no epic: four follow-ups.** [FIX-2632](https://linear.app/fixpoint-labs/issue/FIX-2632)
  renames the existing `row` locals package by package, which takes decided once 19's ratchet
  whole-tree. [FIX-2611](https://linear.app/fixpoint-labs/issue/FIX-2611) asks whether yes/no
  functions start with `is`, `has` or `does`. [FIX-3137](https://linear.app/fixpoint-labs/issue/FIX-3137)
  folds the two parsers the vocabulary checks read declared names through.
  [FIX-3131](https://linear.app/fixpoint-labs/issue/FIX-3131) fixes three flaky workforce tests
  that block unrelated changes. Lessons merged in [PR #6238](https://github.com/fixpoint-labs/flow-state-dev/pull/6238).

## Before the epics

The original pass ran in May as 19 issues in three tiers: cleanup, editorial, refactors. **16 done,
1 canceled, 2 open.** Both open ones are package extractions: the model layer, still here and
waiting on the model-layer complexity question, and voice, since moved to the Realtime Voice
project. The tier structure is not carried forward; later work runs as epics or as single issues.

**82 open issues sit under no epic**, 24 of them bugs, among them clean SDK's handoff and
follow-up, FIX-2739 and [FIX-2737](https://linear.app/fixpoint-labs/issue/FIX-2737). The two largest clusters are resource-store
correctness, where stores disagree or silently discard a write, and model strings. Neither has an
epic yet.

## What is deliberately not next

- **An epic for every open issue.** A single bug with a known fix takes the bug route on its own;
  an epic is for a set sharing one objective.
- **The model-layer extraction** before the question of how much of that layer is essential is
  answered.
- **Session delivery on a queue host.** It is Public Launch's hard gate; this project only
  documents the fence.
- **A heartbeat or keep-alive product.** Keeping flows alive teaches what exists.
- **Writing the task-collection methods once**
  ([FIX-2462](https://linear.app/fixpoint-labs/issue/FIX-2462)), taken out of clean SDK into
  Backlog until it is settled whether workforce keeps its own task-collection methods.
