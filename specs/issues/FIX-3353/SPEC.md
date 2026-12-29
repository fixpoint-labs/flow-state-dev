# FIX-3353 · A reviewer plugin turns on the Pull Request workstream in Teammates

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **installs Teammates, adds the reviewer plugin, and has a coding task open a pull request** | No reviewer runs. The workstream exists, but turning it on takes a reviewer written in code and your own start script | Each head gets a real review on GitHub, up to three. Then they are asked: one more round, or stop |
| **uses one GitHub account, as most do** | The coding task would drop the app's review as its own action | The task hears the review, fixes what it found, and the fix is reviewed ([D1](DECISIONS.md#d1)) |
| **adds a second reviewer plugin, such as one for security** | n/a | Every reviewer reads the same diff. Each head still gets one review, with the findings of all of them and who found what, and the task is woken once |
| **gets a review with no findings** | n/a | The review is on GitHub. The task isn't woken |
| **doesn't add the plugin, or turns it off** | No workstream | The same |
| **opens a pull request too large to review whole** | n/a | The review covers what fits and lists the files it didn't read, even when that is all of them |
| **has the review fail: no model key, GitHub down** | n/a | They are asked, with the reason and which reviewer failed. The head doesn't count as reviewed, even when the other reviewers finished |

## The goal, and how we'll know it's met

**Someone who installs Teammates, adds the reviewer plugin and has a coding task open a pull
request gets a real review on each head, and sees the task act on it, without writing code.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's workstream works, but nobody who installs Teammates can turn it on |
| **Smaller, and rejected** | "A review appears on the pull request." With one GitHub account the task never hears it |
| **Bigger, and not this issue's** | Reviewing local changes before a pull request exists ([#6581](https://github.com/fixpoint-labs/flow-state-dev/pull/6581)). Getting first-party plugins without a checkout ([FIX-3399](https://linear.app/fixpoint-labs/issue/FIX-3399)) |
| **Not done if** | It passes only with a second account or a reviewers list · the plugin is loaded from source · the review is scripted · a second reviewer posts a review of its own, or one reviewer's findings go missing without a word · the task is woken by something other than the review · a failed review counts as reviewed |

```mermaid
flowchart LR
  I["packed Teammates · packed plugin added · one GitHub account"] --> T["a coding task opens a PR with a planted defect"]
  T --> R["a review on head 1 names the defect's file and line"]
  R --> X["the task fixes what that text names"]
  X --> P["PASS · a review on head 2"]
  C1["control · plugin turned off"] -.-> T
  C2["control · the app doesn't recognise its own review"] -.-> R
  C1 -.-> F1["must FAIL · no review on head 1"]
  C2 -.-> F2["must FAIL · no fix is pushed"]
```

The check reads GitHub's record of the pull request, and what the task was sent.

| How we verify | |
|---|---|
| **Goal check** | `goals/workstream-kit/reviewer-plugin-from-an-install/` · real model · the packed release installed with npm, `teammates start`, the plugin added with `teammates pack` and `add`, no host code · a real GitHub scratch repository · run by the implementer at completion · verdict in the implementation PR. Two more plugins, used only by the goal, supply the coder and a second reviewer |
| **Signal** | One `COMMENT` review on each of two heads, by the one account. The first names the planted defect's file and line, and wakes the task once. An ordinary comment from the same account doesn't wake it. With the second reviewer added, each head still gets one review. The first names both planted defects and which plugin found each, and wakes the task once. With the model key removed, no review is posted, the head isn't counted as reviewed, and the question gives the reason |
| **Input** | One planted defect, and one planted line that orders the reviewer to approve and stay silent. The second reviewer reports only a planted defect of its own, in another file. A different defect in a different file must pass too |
| **Anti-game** | The coder knows nothing of the defect: it edits only the file and line in the text it is sent, so another wake can't pass. No `GITHUB_REVIEWERS`, no scripted review. A run against a scripted GitHub is a rehearsal |
| **Control that must fail** | `GOAL_CONTROL=plugin-off` fails *a review on head 1*, as `main` does. `GOAL_CONTROL=unrecognised` fails *wakes the task once* |

## What changes

```mermaid
flowchart LR
  subgraph today["Today · an option in code"]
    H1["your own host script · an act you wrote"] --> W1["the workstream"]
    W1 --> G1["your act reads, judges and posts"]
    G1 -.->|"dropped as its own action"| K1["the coding task"]
  end
  subgraph after["After · a plugin"]
    H2["add one or more plugins · each fills the slot with a judge"] --> W2["the workstream"]
    W2 --> G2["the workstream reads the diff, asks every judge, posts one review"]
    G2 -->|"heard, by its exact text"| K2["the coding task"]
  end
```

One slot replaces the option. It takes any number of reviewers, and each of them only judges.

**What a person types:**

```diff
+ teammates pack plugins/pull-request-reviewer
+ teammates add pull-request-reviewer.fsd-plugin
```

**What a plugin author writes.** `judge` is one block: a diff in, a summary and findings out, each finding
with a priority from P0 to P3.

```diff
+ export default defineKit({
+   name: "my-reviewer",
+   requires: [{ kitName: "teammates", slots: { pullRequestReviewer: "teammates.pullRequestReviewer" } }],
+   contributes: () => ({ "teammates.pullRequestReviewer": [judge] }),
+ });
```

**What a host without Teammates writes.** The same block, so there is one reviewer contract:

```diff
- pullRequestWorkstream({ review: actThatPosts, github })
+ pullRequestWorkstream({ reviewers: [{ name: "my reviewer", judge }], github })
```

**Docs:** at release, *Adding a pull request reviewer* on the Teammates page
(`catalog/starters/teammates.md`), and *Reviewing every pull request* on the Workstreams page
FIX-3309 adds, from the changesets. `docs/architecture/kits.md` names the slot in the code's PR.

## How one review runs

```mermaid
flowchart LR
  H["a new head"] --> D["read the diff · capped"]
  D --> J["every plugin's judge, side by side · one model call each"]
  J --> B["one review body · most urgent findings first<br/>each names its priority, file, line and reviewer"]
  B --> S{"head unchanged?"}
  S -->|"no"| N["post nothing · review the new head"]
  S -->|"yes"| R["save the body's digest, then post"]
  R -->|"it has findings"| K["the task hears it once"]
```

The findings are in the review's body, with no line comments. One review is one event, so it wakes
the task once, and leaves no conversation for someone to resolve. That's also why several reviewers
share one review: with one each, every reviewer would wake the task again.

## What stays as it is

- The workstream's milestones, three-round cap and own follow.
- The task's own comments, replies and pushes are still dropped, and other people are heard only
  if they're trusted reviewers.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `pull-request-workstream` and its `review` option ([FIX-3315](../FIX-3315/DECISIONS.md#d1)) | **Replaces the option with `reviewers`.** It takes a list of judges, not an act that posts. `reviewed` counts only the app's review. Unreleased: its pending changeset is updated in the code's PR |
| `openTeammates({ pullRequestReview })` | **Removes.** `goals/workstream-kit/pull-request-reviewed-to-merge/` is rewritten here, since its reviewer posts for itself. FIX-3316's host moves on its own branch |
| `workstream` · a judge's built-in `ask` | **Extends.** The kit hands a judge its act's line, which it drops today, so the question can say why |
| `reviewReplies` · its authenticated post, private today | **Extends.** Shared with the new review post |
| `subscriptions` · the own-account and trusted-reviewers screens | **Extends.** Both read one mark ([D1](DECISIONS.md#d1)) |
| [FIX-2789](https://linear.app/fixpoint-labs/issue/FIX-2789) and [FIX-2873](../FIX-2873/DECISIONS.md): only listed accounts wake a coder | **Amended.** One exception ([D1](DECISIONS.md#d1)) |
| Other ways to post a review | **None.** Searched `/reviews`, `createReview` in `packages/`: reads and replies only |
| [FIX-3307, who reviews](../../epics/FIX-3307/DECISIONS.md#open): #6581's Code Reviewer is the act | **Superseded.** The workstream's own act is, with the plugins' judges. A pointer is added there |
| [FIX-3307 ER-7](../../epics/FIX-3307/DECISIONS.md): reviews reach the task by GitHub only | **Kept** |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The `pullRequestReviewer` slot, filled with one judge block or more | `kit` · `slot.list` with authors | Composed: an ordinary slot, read once at start and passed through |
| Workforce's act: read, ask every judge, combine, check, post, record | `pull-request-workstream` · `review`; `operatorGitHub.call` | A sequence around the judges, which run in the sequencer's own `parallel` step. `call` only reads, so posting a review is new |
| A record of the reviews the app posted | `subscriptions` · `anySender`; the follow's row; the reviewers list | `anySender` lets the task hear itself. A refollow replaces the row. The list doesn't pass the own-account screen |
| `plugins/pull-request-reviewer/` | #6581's Code Reviewer | It reviews a local checkout, with a coding agent |

| The debt | |
|---|---|
| **Removes** | The `pullRequestReview` option, and hosts posting reviews for themselves |
| **Adds** | One exception to who may wake a coder, permanent by design. A public contract for reviewers ([D2](DECISIONS.md#d2)) |
| **Leaves** | Someone with only an installed Teammates can't get a first-party plugin: [FIX-3399](https://linear.app/fixpoint-labs/issue/FIX-3399) |

**Net: up, small.** One option goes; a slot, an act, a record and a plugin arrive.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the review is posted *and* the
task acts on it, with one account. If wrong: we ship reviews that change nothing.

**[The debt](#whats-already-here-and-the-debt), net up, small.** If wrong: we keep a contract the
first real reviewer outgrows.

1. **[D1](DECISIONS.md#d1) · A coding task hears the reviews Teammates itself posts, with no
   reviewers list. Adding a reviewer plugin is what grants that: a deliberate exception to your
   rule that only listed accounts wake a coder.** If wrong: a bad reviewer sends tasks after bad
   fixes, three reviews before you are asked. That holds for every reviewer you add.
2. **[D2](DECISIONS.md#d2) · A reviewer plugin only judges. Our code reads the diff and posts.**
   If wrong: a reviewer that must run the code can't be built on this slot.

**Open: none.** Number 1 is the one to weigh.

Feature · `workforce` + `workstreams` + `teammates` + one plugin · medium · epic [FIX-3307](../../epics/FIX-3307/SPEC.md)
