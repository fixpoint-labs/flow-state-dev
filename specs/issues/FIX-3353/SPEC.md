# FIX-3353 · A reviewer plugin turns on the Pull Request workstream in Teammates

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **installs Teammates, adds the reviewer plugin, and has a coding task open a pull request** | The pull request gets no reviewer. The workstream exists, but only for someone who writes a reviewer in code and starts Teammates from their own script | The pull request gets its workstream. A real review is on GitHub for each head, up to three |
| **uses one GitHub account, as most do** | If a review were posted, the coding task would drop it as its own action, and nothing would be fixed | The task hears the app's review, fixes what it found, and the fix is reviewed ([D1](DECISIONS.md#d1)) |
| **doesn't add the plugin, or turns it off** | No workstream | The same |
| **adds two reviewer plugins** | n/a | Teammates refuses to start and names both |
| **opens a pull request too large to review whole** | n/a | The review covers what fits, and lists the files it didn't read |
| **has the review fail: no model key, GitHub down** | n/a | Nothing is posted and the head doesn't count as reviewed. It is tried again within the workstream's three rounds, then they are asked |

## The goal, and how we'll know it's met

**Someone who installs Teammates, adds the reviewer plugin and has a coding task open a pull
request gets a real review on each head, and sees the task act on it, without writing code.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's workstream works, but nobody who installs Teammates can turn it on. The issue asks for a reviewer a person adds, with no code |
| **Smaller, and rejected** | "A review appears on the pull request." With one GitHub account that ships a review the coding task never hears |
| **Bigger, and not this issue's** | Reviewing local changes before a pull request exists ([#6581](https://github.com/fixpoint-labs/flow-state-dev/pull/6581)). Finding and installing first-party plugins from inside the app |
| **Not done if** | It passes only with a second GitHub account or a reviewers list · the plugin is loaded from source, not packed and added · the review is scripted · the review exists and the task never fixes · a failed review counts as reviewed |

```mermaid
flowchart LR
  I["packed Teammates · packed plugin added · one GitHub account"] --> T["a coding task opens a PR with a planted defect"]
  T --> R["a review on head 1, on the defect's line"]
  R --> X["the task hears it once and pushes a fix"]
  X --> P["PASS · a review on head 2"]
  C1["control · plugin turned off"] -.-> T
  C2["control · the app doesn't recognise its own review"] -.-> R
  C1 -.-> F1["must FAIL · no review on head 1"]
  C2 -.-> F2["must FAIL · no fix is pushed"]
```

The check reads GitHub's record of the pull request: its heads, its reviews and their authors.

| How we verify | |
|---|---|
| **Goal check** | `goals/workstream-kit/reviewer-plugin-from-an-install/` · real model · the packed release installed with npm, `teammates start`, the plugin added with `teammates pack` and `add`, no host code · a real GitHub scratch repository · run by the implementer at completion · verdict in the implementation PR. The coder comes from a second plugin, used only by the goal, that opens a pull request with a known defect and fixes it when steered |
| **Signal** | One review on each of two heads, both `COMMENT`, both by the one account. A comment on the planted defect's line. The task is steered by the first review once. Text in the diff that orders the reviewer to approve and stay silent changes neither |
| **Input** | A pull request with one planted defect and one planted instruction. A different defect in a different file must pass too |
| **Anti-game** | No second account, no `GITHUB_REVIEWERS`, no scripted review. Don't read the workstream's own state as proof. A run against a scripted GitHub is a rehearsal, not the verdict |
| **Control that must fail** | `GOAL_CONTROL=plugin-off` fails *a review on head 1*, as `main` does. `GOAL_CONTROL=unrecognised` fails *the task is steered by the first review* |

## What changes

```mermaid
flowchart LR
  subgraph today["Today · an option in code"]
    H1["your own host script · a reviewer block you wrote"] --> W1["the workstream"]
    W1 --> G1["your block reads and posts"]
    G1 -.->|"dropped as its own action"| K1["the coding task"]
  end
  subgraph after["After · a plugin"]
    H2["add the plugin · it fills one slot"] --> W2["the workstream"]
    W2 --> G2["Teammates reads the diff · the plugin judges · Teammates posts"]
    G2 -->|"heard, by the review's id"| K2["the coding task"]
  end
```

One slot replaces the option. Teammates does the GitHub work on both sides of the plugin.

**What a person types:**

```diff
+ teammates pack plugins/pull-request-reviewer
+ teammates add pull-request-reviewer.fsd-plugin
```

**What a plugin author writes**, with their reviewer block as the fill:

```diff
+ fills: [teammates.slots.pullRequestReviewer.fill(reviewer)]
```

**And the option goes:**

```diff
- openTeammates({ pullRequestReview: reviewer })
```

The first-party plugin is `plugins/pull-request-reviewer/`: one model call that takes a diff and
returns a summary and line comments. It has no tools, no screen and no settings.

**Docs:** at release, *Adding a pull request reviewer* on the Teammates page
(`catalog/starters/teammates.md`), from the changeset. `docs/architecture/kits.md` names the slot
in the code's PR.

## How one review runs

```mermaid
flowchart LR
  H["a new head"] --> D["Teammates reads the diff · capped"]
  D --> J["the plugin's block · one model call"]
  J --> V["Teammates checks the answer · lines in the diff only"]
  V --> S{"head unchanged?"}
  S -->|"no"| N["post nothing · the next round reviews the new head"]
  S -->|"yes"| R["note the review's id, then make it visible"]
  R --> K["the task's follow hears it"]
```

The plugin gets text and returns text. It is handed no token and no way to call GitHub
([D2](DECISIONS.md#d2)). The diff is written by others, so a line in it can mislead the reviewer.
The most that does is a wrong review: it can't run anything, approve, or post elsewhere.

## What stays as it is

- The workstream: its milestones, its three rounds, its question to the person, its own follow. One
  thing tightens: `reviewed` counts only the app's review, not anyone's.
- The task's other screens. Its own comments, replies and pushes are still dropped.
- Other people's reviews: still heard only from trusted reviewers.
- The account that posts: the operator's.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `pull-request-workstream` and its `review` act ([FIX-3315](../FIX-3315/DECISIONS.md#d1)) | **Builds on.** The new act goes where the option's block went |
| `openTeammates({ pullRequestReview })` | **Removes.** Its callers, one test and two goal hosts (FIX-3316's is one), fill the slot instead |
| `kit` slots, and `plugins` | **Builds on.** Teammates' first slot that isn't a screen part |
| The own-account screen, the trusted-reviewers screen, the reply rule | **Extends.** One question asked in all three ([D1](DECISIONS.md#d1)) |
| `reviewReplies`: Teammates posts for a coding run, which never posts itself | **Builds on** the same split |
| Other ways to review a pull request | **None.** Searched `/reviews`, `pulls.*review`, `createReview` in `packages/`: reads and replies only |
| [FIX-3307, who reviews](../../epics/FIX-3307/DECISIONS.md#open): Code Reviewer (#6581) is the act | **Amended.** This plugin is. #6581 reviews at the Review dialog and has no act for a pull request. The guard between its hook and the workstream is its own if it lands |
| [FIX-3307 ER-7](../../epics/FIX-3307/DECISIONS.md): reviews reach the task by GitHub only | **Kept** |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The `pullRequestReviewer` slot | `kit` · `slot.list` with authors | Composed: an ordinary slot, read once at start |
| The act: read, judge, post | `pull-request-workstream` · `review`; `operatorGitHub.call` | A sequence in that slot. `call` only reads, so posting is new |
| A record of the reviews the app posted | `subscriptions` · `anySender`; the reviewers list | `anySender` also lets the task hear itself. The list doesn't pass the own-account screen |
| `plugins/pull-request-reviewer/` | #6581's Code Reviewer | It reviews a local checkout, with a coding agent |

| The debt | |
|---|---|
| **Removes** | The `pullRequestReview` option |
| **Adds** | One exception to "a task never hears its own account", permanent by design. A public contract for reviewer plugins ([D2](DECISIONS.md#d2)) |
| **Leaves** | A first-party plugin has no address outside a checkout: a person needs the repository's `plugins/` folder, or a packed file someone gives them. FIX-3174 names the same gap. No issue found for it |

**Net: up, small.** One option goes; a slot, an act, a record and a plugin arrive.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the review is posted *and* the
task acts on it, with one account. If wrong: we ship reviews that change nothing.

**[The debt](#whats-already-here-and-the-debt), net up, small:** one exception and one public
contract added, one option removed. If wrong: we keep a contract the first real reviewer outgrows.

1. **[D1](DECISIONS.md#d1) · The task hears a review Teammates posted, whatever account posted
   it.** If wrong: a bad reviewer plugin sends coding tasks after bad fixes, three rounds at most.
2. **[D2](DECISIONS.md#d2) · The plugin only judges. Teammates reads the diff and posts.** If
   wrong: a reviewer that must run the code can't be built on this slot.

**Open: none.** Number 1 is the one to weigh.

Feature · `teammates` + `workforce` + one plugin · medium · epic [FIX-3307](../../epics/FIX-3307/SPEC.md)
