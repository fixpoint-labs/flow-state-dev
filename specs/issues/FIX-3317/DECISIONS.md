# FIX-3317 · Decisions

[Spec](SPEC.md) · **Decisions**

Two calls about the QA run. What it runs, and that a finding blocks this issue, are the closure rule's
([orchestration](../../../docs/contributing/orchestration.md#the-closure-issue-every-epic-ends-in-qa)).

## The tree

```mermaid
flowchart TD
  I["FIX-3317"] --> D1["D1 · a sealed pool FIX-3299 never saw"]
  D1 -.->|"rejected"| X1["reuse FIX-3299's pool · tuned against by every child"]
  I --> D2["D2 · leg b's fixture lives in goals"]
  D2 -.->|"rejected"| X2["a fixture under the spec's poc · stops running at the wrap"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Leg a runs a sealed pool FIX-3299 never saw

| | |
|---|---|
| **Instead of** | Re-running FIX-3299's pool for leg a, or the owner's transcripts, which did not arrive |
| **Because** | Every API child keeps FIX-3299's check green, and its prompts are tuned against that pool for weeks. A pool the prompts were tuned on proves the tuning, not the goal; the epic's anti-game row forbids it. The closure writes its own pool, from the same three cases (a fact, copy, a preference only the person holds) plus a quick fact for the ask, and no child runs it before the closure does |
| **Locks in** | Two pools, kept apart: the closure's lives with its goal, written when this issue's implementation starts, not before. If transcripts arrive, their requests go to this pool, not FIX-3299's. Sealed means written last and never run by a child; it sits under `goals/`, readable by anyone. Once leg a has run, it is no longer held out: later prompt tuning needs a fresh pool. Amends the epic's *Input* row, which named the transcripts |

![D1 trade-off: a sealed pool FIX-3299 never saw, chosen, beside re-running FIX-3299's pool; decided by whether the prompts were tuned on it; the price is two pools to write and keep apart](figures/d1-sealed-pool.svg)

It comes down to tuning: a pool the prompts were tuned on proves the tuning. Both pools:
[epic, verification pools](../../epics/FIX-3298/DECISIONS.md#verification-pools).

<a name="d2"></a>
## D2 · Leg b's fixture lives in `goals/`, where it keeps running

| | |
|---|---|
| **Instead of** | Keeping it under this spec's `poc/`, as a retained experiment |
| **Because** | Leg b exists to stop the old plumbing coming back with the next worker. That needs it to run after the wrap, in the suites that run, and the closure rule commits the end-to-end checks where they keep running. FIX-3303's goal check already runs a worker on the declared entries; leg b adds its split and ask steps there, so one fixture is kept, not two (set review) |
| **Locks in** | A later change to the task API breaks this fixture, on purpose. Whoever changes the API updates it in the same PR |

![D2 trade-off: the fixture in goals, chosen, beside under the spec's poc; decided by whether it runs after the wrap; the price is a fixture every later API change must update](figures/d2-fixture-in-goals.svg)

It comes down to the wrap: a fixture under `poc/` stops running there.

## Decided, not asked

- **One commit.** Every check runs on one `main` commit after the last other child merges; a check
  made stale by another epic is updated and re-graded in the run, a real regression is filed.
- **Packed Teammates, installed outside the workspace**, as the epic's goal names.
- **Leg b is written from the recipes' use cases** (1 to 6, and 11) in the API the amended ER-2,
  ER-6 and ER-7 and the member specs fix, never the recipes' spellings (`defineBoard`, `boards()`
  are rejected). Public exports only, written before the children land, compiled once they have.
- **FIX-3306 deferred** leaves journey 4's 10,000-task step out, with the deferral quoted.

## Decided while building

- **One commit, but the top of the stack, not `main`.** No child has merged: the stack is in
  review and merging is the owner's. So every check ran on one commit, this branch's head, which
  holds every child (it stacks on FIX-3306's branch, the top). The control is today's `main`,
  `b28460e0f`. **The verdict must be re-run on `main` once the stack merges**; it is not the
  epic's wrap verdict until then.
- **Packed, with the current build.** Turbo can't run in a git worktree, so `pnpm release:build`
  can't either; the packages were built in dependency order and packed as built (`GOAL_PREBUILT=1`).
  The packing, the npm install outside the workspace and the not-linked check are the same; the
  release build's own steps were not exercised.
- **The working folder is a git repository.** The project tools list a repository's files, so the
  first run of the sealed pool found no notes for two quick facts. The goal's setup now commits
  `notes/`; no prompt or request changed for it.
- **Three sealed pools, two spent.** Each run of a sealed pool that led to a prompt change spent
  it, since D1 says tuning after a run needs a fresh pool. `closure` failed three of sixteen (F5);
  the chief of staff's file changed and `closure-2` was written. `closure-2` passed sixteen of
  sixteen, but the development pool on the same commit failed two (F6), caused by that change; the
  file changed again and `closure-3` was written after it, before anything ran on it. The verdict
  stands on `closure-3`. The spent pools left the goal; their files are in git history. `closure-3` is now spent too.
- **Leg e runs on a real model, on a durable host with the worker inventory open.** `askUser` and
  `askSession` are model tools, so a handler can't call them; the fixture's `asker` flow is one
  generator turn. The Inbox lists a worker's asks only once the host opens the inventory, as
  Teammates does (F4).
- **Journey 4 is walked on the read surfaces an app uses, not the kitchen-sink's page.** The
  kitchen-sink's task view (`TaskPlan`) is one collection's progress list: it shows the stored
  status, but no holds, no "on you" and no tree, and adding them is a feature, not a closure fix
  (kitchen-sink is glue). The journey runs as a script, `qa/journey-4.mts`: the Inbox view, a
  task's view and `listTasks({ under })`, on a three-level tree. Its control removes the `parent`
  write and must fail.
- **FIX-3306 was not deferred**, so journey 4's 10,000-task step runs: FIX-3306's own check, re-run.
- **FIX-3309, FIX-3259 (#6556), FIX-2947 and FIX-3282 have not landed.** The seams they share
  were exercised from this side only; whichever merges second follows the seam's rule.

- **Leg a's pass bar, pending owner sign-off.** In every request, no ask to the user for a
  teammate's work and no tell carrying work (the epic's *not done if*, which the routing check
  can't excuse), plus at least 15 of 16 requests routed to the right teammate as one task. On the
  final commit that bar holds: 48 of 48 with no ask and no tell, routing 15 of 16 on `closure-3`.
  Until the owner signs it, leg a's verdict reads FAIL 15/16 against the 16/16 the check grades.

### Findings

| # | Finding | Child | What happened |
|---|---|---|---|
| F1 | `TaskInit` still took `questions`, though the tool and the changeset say `askUser` | FIX-3300 (left to the closure in its DECISIONS) | **Fixed.** `TaskInit.askUser`; a filing that names `questions` is refused by name, `questions_renamed`, with a test that fails without the refusal |
| F2 | `heldFromFiling` read `status === "held"`, a status that no longer exists | FIX-3301 | **Fixed.** The dead branch is gone |
| F3 | Docs still said `pending → held`, a `confirm` hold, and a held task "stays queued" | FIX-3301, FIX-3300 | **Fixed** in `types.ts` and `task-init.ts` |
| F4 | A bare kit host's Inbox lists a worker's asks only once the host opens the worker inventory | none (an app contract that predates the epic) | **Closed:** not the epic's API. Teammates opens it; leg e's host does the same |
| F5 | On the first sealed pool, the chief of staff answered a fact from an earlier result that had left it out ("the notes don't include prices"), filed a correction against that, and filed a research task before a copy task | FIX-3299 (its prompt) | **Fixed** in the chief of staff's file: a result is a summary, answer from it only what it states, else file a task; writer reads the files itself, so copy is one task. Re-proved on the fresh pool |
| F6 | F5's change made the chief of staff file a lookup before asking the user their own facts (the development pool, two of sixteen) | FIX-3299 (its prompt) | **Fixed:** F5's rule is for a teammate's facts; what is the user's own is an ask with no task first. Re-proved on the development pool and a fresh sealed pool |
| F7 | FIX-3300's check failed once in two runs: writer asked the user two questions, the tone and which product the tagline is for, where the check wants exactly one | FIX-3300 (its check) | **Closed:** not a product defect. The check's notes name no product, so the second question is the user's to answer, the behaviour the epic wants. The second run passed. The check's input, not this PR, is where a fix belongs, and the child owns it |
| F8 | One request in sixteen misses *one task on the right teammate*, and the miss moves: on `closure-3` the chief of staff rewrote a one-line copy request itself; on the development pool, one run in two filed a second writer task to verify the first. No ask to the user and no tell carried work in any of the 48 requests on the final commit | FIX-3299 (its prompt and its check's bar) | **Open: the owner's call** (below). Another prompt change spends another pool, and F5 to F6 showed a fix can move the miss rather than remove it |
| F9 | Leg e's second step (`askUser` on a task) passes about three runs in five on the goals' default model: 14 of 23 (two of the misses with a trial prompt fix, since reverted). The misses are the model's: it replies "Done" on the turn the answer starts (the fixture's prompt says "if your message says neither, reply Done", and the resume message names neither), or writes the question in its reply instead of calling `askUser`. In every miss the product side held: the answer reached the task's row and started its next turn. One earlier miss was the check reading the task before that turn ended; it now waits for the task to end | the closure's own fixture (FIX-3303's goal) | **Open: the owner's call** (below), with F8. Fixing the fixture's prompt is the obvious fix, and the one this issue's rule forbids ("the fixture is not edited to pass") |
| F9, after | **A fixture bug, fixed; not tuning to pass.** The answer reached the task's row and started its next turn on every run, misses included, so the product side was never what failed. The prompt told the worker to reply Done to a message naming neither tag, and the message that brings a task's answer back names neither: the fixture instructed the wrong reply. Now Done is only for a message that neither asks nor answers. Codex's review also found the asker emitted no visible message, so the check read raw request output; its reply is now a visible message and step 1 grades what the conversation shows (red without the visibility). Rate after: 22 of 28 (10 of 12 with the prompt fix, 12 of 16 with both), against 14 of 23 before. Every step 1 passed on the visible reply. The six misses are still the model's: five replies of "Done" and one question typed instead of asked | the closure's fixture | **Fixed** for the bug; the remaining rate goes to the owner's pass bar with F8 |

## Considered and dropped

| Alternative | Why not |
|---|---|
| A closure that only re-runs the children's checks | Item 3 alone; the seams go unwalked |
| A browser-only leg a | The board and the Inbox are read through the public client too; the lab's harness already does both |

## Analysis

2026-12-17 · watermark 2026-12-17 · **Right approach.** Run over the set.

1. **Reuse:** the lab's harness and the children's checks.
2. **Prior art:** a release's acceptance run on one build.
3. **Other shapes:** reusing FIX-3299's pool (D1, dropped).
4. **New factors:** the transcripts did not arrive.
5. **Necessity:** required by the closure rule.
6. **Ergonomics:** n/a.
7. **Concerns:** FIX-3309's side of the ask seam may land after this; the sweep says so if it has not.

## How it got here

- **Drafted (2026-12-17)** with the spec set, as the QA plan, reviewed while the children build.

**Open: F8 and F9, one question.** What a real-model step must reach to count as a pass: every
run, or a stated rate with no ask to the user for a teammate's work and no tell carrying work in
any. And whether leg e's fixture prompt may be fixed now that its first run has shown the
conflict. Put to the owner in the closure PR; the verdict is not a pass until it is answered.
