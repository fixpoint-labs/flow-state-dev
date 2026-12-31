# FIX-3481 · Work Items: one shared record that outlives the task and session working on it

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **cancels a task while its work is still open somewhere else** | The status sits in that task's session, and stops there | The status is on a record of its own. It stays open, and keeps hearing what happens |
| **starts a second task on the same work** | Gets a second status, which can disagree with the first | Finds the same record |
| **shares an org with someone doing the work** | Can read a copy of the status, never bring it up to date | Reads the record itself, and can press *Refresh* |
| **looks while the source can't be read** | Has nothing to look at | Sees the last facts, their age, and why the last try failed |
| **writes a kit for another kind of work** | Builds storage, listening and refreshing again | Describes the kind of work, in one place |

*Today* is the old Workstream package, which the shipped app never turned on. Nobody sees the new record
on a screen yet either. [FIX-3483](../FIX-3483/SPEC.md) adds the first kind of work, a pull
request, and [FIX-3484](../FIX-3484/SPEC.md) shows it.

## The goal, and how we'll know it's met

**A piece of work has one record in the org. It outlives every task and session that works on it, and
closes only when its source says so.**

| Is it the right goal? | |
|---|---|
| **The real need** | Know where a piece of work stands, whoever is working on it ([FIX-3435](../../epics/FIX-3435/SPEC.md#the-goal)) |
| **Smaller, and rejected** | Keep today's progress entry and stop ending it with the task. It's filed under one user's one session, so a second task still gets a second one |
| **Bigger, and not this issue's** | Goals, milestones, plans, links, and someone holding the item. Phases 2 and 3 |
| **Not done if** | Two callers can make two records for one thing · an old answer overwrites a newer one · a failed read wipes the last facts, or closes the item · another org can tell that an item exists |

**No goal check of its own.** A goal check grades what a person sees, and here there's nothing to see.
Tests in the package prove it instead. They run the real kit on the real engine, with a made-up kind of
work whose source the test controls. The epic's
[four checks](../../epics/FIX-3435/SPEC.md#phase-1-the-core) run on the record in FIX-3483, and on real
screens in FIX-3484.

| The test | Passes when |
|---|---|
| **One record** | Two sessions, then two users, open the same item at once. One record exists, and it's for whoever made it |
| **Outlives the work** | The session that opened it is deleted. An event still reaches the item, and it closes |
| **Old answer last** | One look starts and stalls. A second look starts, reads "merged" and saves. The first then finishes. The item still says merged |
| **Failed look** | The source refuses, times out, or answers nonsense. The old facts, their time and the outcome stay, and the reason shows |
| **Opens again** | A closed item's source says open. The outcome clears in the same save as the new facts |
| **Someone else** | Another person in the org reads the item and refreshes it with their own access. Someone in another org gets the same answer as for an item that was never made |

**Controls that must fail:** *one record*, run against today's `openWorkstream` with the same key from two
sessions. *Old answer last*, run with the check inside the save taken out.

## What changes

![Today two sessions on the same work each keep their own status and copy it to an entry of their own. After, both open one record in the org, a small session of its own listens for it, and the record holds the facts, the outcome and when it last looked](figures/one-record.svg)

Read the bottom row. Today there's one entry per session; after, there's one record per piece of work.

**What a kit author writes:**

```diff
+ export const pullRequest = defineWorkItemType({
+   name: "pull-request",
+   description: "A change proposed to a repository.",
+   facts: pullRequestFacts,          // a zod schema
+   outcomes: ["merged", "closed"],
+   look: readFromGitHub,             // { key, session } in; { facts } or { failed: "why, in a sentence" } out
+   accept: mergedOrClosed,           // facts in; one of the outcomes, or null for "not yet"
+ });

  contributes: () => ({
+   [WORK_ITEMS_KIT.slots.types]: { "pull-request": pullRequest },
  })

  // in a block that runs as the person doing the work
+ await openWorkItem(ctx, { type: "pull-request", key });
```

**What an app adds:** `workItems()` in its list of kits, with no options. It needs `workforce()`, and an app
without that refuses to start and says so.

**What a screen reads:** the org's live view `item`, given `{ type, key }`. It answers the item, or nothing.
The action `look` takes the same input. Opening a panel and pressing *Refresh* both call it. A browser
gets both from `@flow-state-dev/work-items/browser`: `workItemView`, and `lookAtWorkItem`.

```mermaid
flowchart LR
  E["the source reports something"] --> L["look · reads as whoever is asking"]
  R["Refresh, or a panel opens"] --> L
  O["a task opens the item"] --> L
  L -->|"facts"| A["accept · an outcome, or not yet"]
  A --> S["one save · facts and outcome together"]
  L -->|"couldn't"| F["last facts stay · the reason is kept"]
```

Every path runs the same step. An event only says "look again", and none of its words are kept or read.

**Docs:** at release, `reference/kits.md` lists `workItems()`, since an app that uses GitHub has to install
it (FIX-3483). How to write a type of your own waits for phase 2, when a second type tests its shape. The
word *Work item* goes in `docs/contributing/glossary.mjs` now, and is published with that page.

## What stays as it is

- `packages/workstreams`, beside the new package. The epic says it "becomes" work items. That takes two
  steps: this package now, and the old one removed in phase 2, once its last useful code has moved.
- Tasks, the task board, and how review comments reach a coding task.
- Core and the engine. Nothing there changes.
- The word "goal". Items have none in phase 1.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `workstream-progress`, `packages/workstreams/src/progress.ts` | **Leaves alone.** One entry per owner and session, and a copy |
| Org collections with no browser access, such as Workforce's subscription index | **Builds on.** The record is one of these |
| `updateStateWith`, which runs a write's check again on the newest record | **Builds on**, for every rule |
| Sessions with a worked-out id and a check on who may make them, `derive-session-id.ts` | **Builds on.** Same shape, for the item's listening session |
| `defineView`, kits and their slots | **Builds on.** The flow goes in Workforce's `flows` slot, which hands it what it needs to hear messages |
| `refreshPullRequests` in `harness-manager` | **Leaves alone.** It updates each session's own list of pull requests, for one user |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The record and its functions | `workstream` · its progress entry | The engine lets only the owner write that entry, so nobody else could refresh it, and the owner's session is part of its address |
| `defineWorkItemType` | `workstream` · `defineWorkstream` | That defines steps of work. This has none: it says how to read a thing and when it's closed |
| The flow `work-item` | An action on the coding flow | An item with no task still has to hear a merge |

| The debt | |
|---|---|
| **Removes** | Nothing yet. FIX-3482 removes the old Pull Request workstream |
| **Adds** | One published package, one flow, one org collection. One quiet session per item, for good |
| **Leaves** | Two packages for similar ideas until phase 2. Old progress entries stay unread |

**Net: up, until phase 2 removes the old package.**

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the record, and nothing that plans or
runs work. If wrong: we ship storage that phase 2 has to reshape.

**[The debt](#whats-already-here-and-the-debt), net up until phase 2.** If wrong: phase 2 slips, and two
packages for one idea become permanent.

1. **[D1](DECISIONS.md#d1) · Anyone in the org can read an item's last facts, even if they can't open the
   source themselves.** If wrong: a private repository's pull request titles reach someone who shouldn't
   have them.
2. **[D2](DECISIONS.md#d2) · Anyone who can see an item can refresh it, with their own access.** If wrong:
   an item changes, or closes, because of a read its owner didn't ask for.

**Open: none.** Number 1 is the one to weigh.

Feature · new package `work-items` · medium · epic [FIX-3435](../../epics/FIX-3435/SPEC.md), phase 1, piece 2 · blocks FIX-3483
