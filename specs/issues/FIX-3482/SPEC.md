# FIX-3482 · GitHub kit: GitHub leaves Workforce for a package of its own

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **builds an app on Workforce, without GitHub** | Gets about 2,700 lines of GitHub code, and the workstreams package | Gets neither |
| **builds an app that uses GitHub** | Sets `github` on `workforce()` | Installs `@flow-state-dev/github` and lists `github()`. Same events, same sessions, same webhook address |
| **upgrades and changes nothing** | | The app doesn't start. The message says what to install and what to write |
| **uses Workstation** | Reviews, comments and failed checks reach the coding task | The same, with nothing to do |
| **turned on the old reviewer** (`pullRequestWorkstream`) | Every pull request a task opens is reviewed until it merges | It's gone until phase 2 brings a new one. The old version keeps it |

## The goal, and how we'll know it's met

**An app gets GitHub by installing one package, and none without it. Nobody who uses GitHub today
sees a difference.**

| Is it the right goal? | |
|---|---|
| **The real need** | Work items need Workforce, and shouldn't bring GitHub along ([epic, decision 11](../../epics/FIX-3435/DECISIONS.md#d11)) |
| **Smaller, and rejected** | Only mark workstreams private. Workforce needs it, so nobody could install Workforce |
| **Bigger, and not this issue's** | The rest of GitHub, in `harness-manager` (the next set) |
| **Not done if** | Installing Workforce still brings either one · an event is missed, doubled, or reaches someone new · an old setting is ignored instead of refused · a saved follow stops hearing |

```mermaid
flowchart LR
  P["Workforce, packed as npm would get it"] --> E["an empty folder, no GitHub"]
  E -->|"no workstreams, no GitHub, webhook address answers 404"| G["add the GitHub package"]
  G -->|"same signed event reaches the task once"| OK["PASS · goal met"]
  C["control · the packages from before this change"] -.-> E
  E -.->|"under the control"| F["must FAIL · both are there"]
```

The dashed path is the same run on the old packages.

| How we verify | |
|---|---|
| **Goal check** | New: `goals/kits/an-app-without-github-gets-no-github-code/`. Existing, on the new package: `goals/webhook-routing/a-pr-task-hears-its-pr-from-github/`. No model · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | **a:** in the empty folder, npm lists neither package, and nothing in the installed Workforce calls `api.github.com`. **b:** the app starts, and the webhook address answers 404. **c:** with `github()` added, the same event lands once in the task's stored messages. **d:** `workforce({ github })` is refused, and the message names `@flow-state-dev/github`. The existing goal passes unchanged |
| **Input** | A signed review with a comment drawn at random for each run |
| **Anti-game** | Don't read `package.json`, or run from the repository, where every package is found, installed or not |
| **Control that must fail** | The packages from the commit before, on *a*. The existing goal keeps its three controls |

## What changes

![Two pictures of which package needs which. Today Workstation and harness-manager need Workforce, GitHub's code sits inside Workforce, and Workforce and Workstation both need workstreams. After, GitHub is a package of its own that needs Workforce, Workstation needs it, and workstreams is private with no arrow from any of them](figures/packages.svg)

Follow the arrows: afterwards nothing that ships points at workstreams, and Workforce doesn't point at GitHub.

**What an app author edits** ([D2](DECISIONS.md#d2)):

```diff
- import { githubTrustedReviewers, operatorGitHub } from "@flow-state-dev/workforce";
+ import { github, githubTrustedReviewers, operatorGitHub } from "@flow-state-dev/github";

  kits: [
    workforce({
      routines: { providers: [provider], poll },
-     github: { provider, poll: true },
    }),
+   github({ provider, poll: true }),
    harnesses({ workspace, onPullRequestRecorded: reviewers.follow(provider) }),
  ]
```

`github()` takes the old setting's options.

| The code | |
|---|---|
| **Moves** | `service-flows/github/`: ten of its 11 files, 2,325 lines. From the eleventh, `pull-request-workstream.ts` (380), only the 110 or so that read a pull request's state and checks |
| **Deleted** | The rest of that file, the follow's `workstream` option, `endTaskWorkstreams`, Workstation's `pullRequestReview`, and the goal `goals/workstream-kit/pull-request-reviewed-to-merge/`. Its scripted GitHub moves to `goals/lib/`, for FIX-3483 |
| **Stays in Workforce** | What any service uses: `service-flow.ts` (1,082 lines), `internal-events/` (364), `subscriptions/`, and the line *Checked 3 min ago* |

**Every place Workforce uses GitHub's code today:**

| Where | After |
|---|---|
| `kit/workforce-kit.ts` installs GitHub's flow | `github()` puts it in the `flows` slot, which exists ([D1](DECISIONS.md#d1)) |
| `subscriptions/rows.ts` asks for the trusted reviewers screen | Workforce keeps that one saved name ([D1](DECISIONS.md#d1)) |
| `subscriptions/task-teardown-fill.ts` ends a task's workstreams | Deleted. The task's follows still end |
| `service-flows/index.ts` and `internal.ts` export its names | The new package exports the public ones. Nothing uses the other eight |

**Docs**, in the release's docs pass: remove `build/workstreams.md`, its sidebar entry, its nine links
and the glossary's Workstreams table. Redirect it to `catalog/workforce/messaging.md`, which takes its
*Workgroups* section. Move the GitHub part of `reference/workforce.md` to a new `reference/github.md`.
Fix the imports in `build/webhooks/github-reviews.md`, `catalog/workforce/routines.md` and
`reference/environment.md`. Add `github` to `reference/kits.md`, and the changes to the upgrade page.

## What stays as it is

- **Every saved name:** the flow kind `github-service`, so the webhook address too; the provider `github`
  and threads like `github:owner/repo#12`; every `workforce/subscription…` collection; the
  `github-reviewers` list, and the screen of that name; the tool `setGitHubReviewers`. Nothing is migrated.
- `GITHUB_TOKEN` and `GITHUB_REVIEWERS`.
- Workgroups. `openWorkgroup` is Workforce's own, and doesn't use the workstreams package.
- `packages/workstreams` itself, until phase 2 has taken what it needs.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Workforce's `flows` slot, and its `/internal` entry | **Builds on** both. The entry gains nine names |
| `harnesses()`, with `onPullRequestRecorded` and `replies` | **Leaves alone** ([D2](DECISIONS.md#d2)) |
| How `workforce()` refuses `projectCoordinator` by name | **Extends** to `github` |
| The mechanism `pull-request-workstream` ([FIX-3315](../FIX-3315/DECISIONS.md#d1)) | **Removes**, as the epic decided |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The `github` kit | `kit`, `subscriptions` | Composed: a `defineKit` that needs Workforce and fills one slot |

| The debt | |
|---|---|
| **Removes** | About 270 lines of the old workstream, most of its test, its goal, and a dependency in two packages |
| **Adds** | One published package, whose npm name is permanent |
| **Leaves** | Workforce still spots GitHub links in what you type, to keep them with the task it files. `harness-manager` keeps its GitHub parts. The code that reads checks has no caller until FIX-3483 |

**Net: down.** Less code, one package more.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** GitHub moves, and works as before.
If wrong: we ship a package before it does anything new.

**[The debt](#whats-already-here-and-the-debt), net down.** If wrong: a permanent npm name we regret.

1. **[D1](DECISIONS.md#d1) · Workforce gets no new slot.** The epic said two. If wrong: we add one later.
2. **[D2](DECISIONS.md#d2) · The app still hands GitHub to routines and coding runs itself.** If wrong:
   someone forgets one, and a task never hears its reviews.

**Open: none.** Number 2 is the one to weigh.

Improvement · new `github`, `workforce`, `workstation`, `workstreams` · medium · epic FIX-3435 · merges before the next npm release
