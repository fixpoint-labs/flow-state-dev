# FIX-3538 · A pull request gets reviewed until it's good, and its item closes when GitHub says merged

**Spec** · [Decisions](DECISIONS.md)

## Seven people, before and after

| Someone who… | Today | After |
|---|---|---|
| **adds a reviewer plugin, and has a task open a pull request** | No review | Each commit gets one review. The task fixes what it found, and the fix is reviewed too ([D1](DECISIONS.md#d1)) |
| **uses one GitHub account for everything** | The task would ignore our review as its own action | It hears it |
| **has only small findings left after three rounds** | | It moves on, and says what was left. A serious one gets up to five rounds, and then they're asked |
| **cancelled the coding task, and a review finds a bug** | | They're asked what to do ([D2](DECISIONS.md#d2)) |
| **asks for "another review"** | | They get one on the same commit, and no round is used up |
| **is blocked by somebody else's pull request** | | Ours starts nothing until that one merges. If it closes instead, they're told |
| **adds no reviewer** | | The item goes straight to its checks, and says nobody reviewed it |

## The goal, and how we'll know it's met

**Every pull request of ours is reviewed and fixed until only small things are left, without anyone asking,
and nobody else's pull request costs anything until you start it.**

| Is it the right goal? | |
|---|---|
| **The real need** | Code from a coding task is read by something other than what wrote it, before you read it |
| **Smaller, and rejected** | Post one review when it opens. The fix is what most needs a second look |
| **Bigger, and not this issue's** | Reviewing before there's a pull request, approving, merging, and reviewers that run the code |
| **Not done if** | A failed review counts as one · two reviewers wake the task twice · a stranger's pull request starts a review · an item says merged before GitHub does |

```mermaid
flowchart LR
  T["a coding task opens a pull request with a planted defect"] --> R["one review names it · the task fixes it"]
  R --> S["the fix is reviewed · checks go green · merged"]
  S -->|"on real GitHub, in two repositories"| P["PASS · goal met"]
  C["control · the reviewer is turned off"] -.-> R
  C -.-> F["must FAIL · the defect is still there"]
```

The defect is ours and the coder isn't told about it, so a fix can only come from the review.

| How we verify | |
|---|---|
| **Goal check** | `goals/work-items/a-pull-request-is-reviewed-to-merge/` · Workstation packed and installed · the reviewer plugin on a real model · a scratch GitHub repository, then a second one · run by the implementer at completion · verdict in the implementation PR. The other cases run on the scripted GitHub |
| **Signal** | The [epic's first five runs and its seventh](../../epics/FIX-3435/SPEC.md#the-goal), with the cases folded in from FIX-3316 and FIX-3353. And a waiting item hears its outside blocker merge after that repository's 30 events for the hour are used up |
| **Input** | A different defect, file and note for each run |
| **Anti-game** | The coder edits only what a review names. Read GitHub for the reviews, never our own record of them |
| **Control that must fail** | `GOAL_CONTROL=reviewer-off`, on *the defect is fixed*. Second control: `GOAL_CONTROL=merged-on-our-word`, on *not merged until GitHub says so*. Third control: `GOAL_CONTROL=no-thread-follow`, on *the waiting item heard the merge*, after the scripted GitHub sends 30 other events |

## What changes

```mermaid
flowchart LR
  subgraph ours["Ours · starts by itself"]
    A["opened, or marked ready"] --> B["reviewed<br/>up to three rounds, five if serious"]
    B -->|"findings"| F["the coding task pushes a fix"]
    F --> B
    B --> C["checks green"]
    C --> D["GitHub says merged"]
  end
  subgraph others["Somebody else's · waits"]
    O["an item, under Observed"] -->|"you start it"| A2["the same path"]
    O -->|"merged or closed"| E["tells whatever waited on it"]
  end
```

The loop is only between the review and the fix. Everything on the right of it, GitHub decides.

**What a plugin's author writes.** One block that reads a diff and returns findings. Our code does the rest:

```ts
export default defineKit({
  name: "my-reviewer",
  requires: [github],
  contributes: () => ({ [github.slots.reviewers]: { security: reviewDiff } }),
});
```

It's given the title, the description, the goal and the changed files. It returns a summary, and findings with a
priority from P0 to P3, a file and a line.

**Docs:** at release, *Reviewing every pull request* on the GitHub page, from
[FIX-3353](https://linear.app/fixpoint-labs/issue/FIX-3353)'s draft.

## What stays as it is

- A coding task hears reviews and checks from GitHub, and pushes its own fixes. Our own review it hears from the app.
- Only accounts you trust can wake a coding task from GitHub.
- We never approve, and never merge.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `pull-request`, the type from [FIX-3483](../FIX-3483/SPEC.md) | **Extends** with milestones, a default goal and a `work` block |
| `feat/FIX-3353` · reading the diff, asking every reviewer, one review, its record, the retries | **Moves in,** reworked to take a goal and count rounds on the item. Its slot and its tie to the Workstream Kit are dropped |
| `plugins/pull-request-reviewer/`, on that branch | **Moves in.** It fills the GitHub kit's slot |
| `fix-3316-closure` · the packed install and its cases | **Moves in** as this issue's goal |
| The worktree records: each branch we cut, and its repository | **Builds on,** to tell which pull requests are ours |
| `normalize` and `poll` | **Extends** with the branch, draft, ready, back to draft, and reopened, for a whole repository too |
| [FIX-3484's](../FIX-3484/SPEC.md) reopen on opening the panel | **Replaces.** A reopen is now heard |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The `reviewers` slot | Workstation's slot on that branch | An app without Workstation couldn't use it |
| A follow of each repository your tasks work in, or your items wait on | An item's own follow | That one needs an item first. This one is an ordinary subscription to the whole repository, as you ([who watches](DECISIONS.md#watch)) |
| An item for a pull request no task recorded | `openWorkItem` | It makes items only for whoever calls it. This makes one for nobody, and the repository's follow keeps it fresh |

| The debt | |
|---|---|
| **Removes** | Two held branches, [#6797](https://github.com/fixpoint-labs/flow-state-dev/pull/6797) and [#6914](https://github.com/fixpoint-labs/flow-state-dev/pull/6914), which close once this is in |
| **Adds** | A public shape for reviewers, which other people's plugins will depend on. One more poll for each repository you work in, where there's no webhook |
| **Leaves** | A repository that nobody works in isn't watched, so its outside items go stale |

**Net: up.** One slot, one plugin and the review itself. Two long-held branches go.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** it runs by itself on everything we open. If
wrong: you pay for reviews you didn't want.

**[The debt](#whats-already-here-and-the-debt), net up.** If wrong: a reviewer shape we can't change later.

1. **[D1](DECISIONS.md#d1) · Installing a reviewer turns reviews on for every repository you've connected.** If
   wrong: a repository you didn't mean gets reviews under your name.
2. **[D2](DECISIONS.md#d2) · When nobody's left to fix a finding, you're asked.** If wrong: a question about a
   pull request you had already given up on.

**Open: none.** Number 1 is the one to weigh.

Feature · `github`, `plugins/pull-request-reviewer`, with small changes in `workforce` · large · epic [FIX-3435](../../epics/FIX-3435/SPEC.md), phase 2, the rest of piece 6 · built after FIX-3536, beside FIX-3537
