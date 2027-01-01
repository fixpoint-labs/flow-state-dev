# FIX-3482 · Decisions

[Spec](SPEC.md) · **Decisions**

The epic already decided the package, the refusal and what's deleted
([decision 11](../../epics/FIX-3435/DECISIONS.md#d11)).

## The tree

```mermaid
flowchart TD
  I["FIX-3482"] --> D1["D1 · Workforce gets no new slot"]
  D1 -.->|"rejected"| X1["two new slots<br/>GitHub is the only user of both"]
  I --> D2["D2 · the app passes GitHub to each place"]
  D2 -.->|"rejected"| X2["github() fills them all<br/>needs the coding kit installed"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Workforce gets no new slot, and keeps one saved GitHub name

| | |
|---|---|
| **Instead of** | Two new slots, one for GitHub's flow and one for its trusted reviewers screen, as the epic says |
| **Because** | Workforce's `flows` slot already takes a flow built on its workers, which is what GitHub's is. The screen matters in one place: a follow saved by an old version is refused unless it lists the screen `github-reviewers`. That's one name in saved data, not worth a slot |
| **Locks in** | Workforce owns the name, and the GitHub package imports it. The check answers the same with or without GitHub installed |

![How Workforce lets go of GitHub: the slot it has plus one saved name, chosen, beside two new slots. Decides it: what Workforce gains. Price: one GitHub name stays in Workforce](figures/d1-no-slot.svg)

It comes down to what Workforce gains: nothing, or two slots with one user each.

**What would change my mind:** a second service whose old follows need the same check.

<a name="d2"></a>
## D2 · The app passes GitHub to routines and coding runs itself, as it does today

| | |
|---|---|
| **Instead of** | `github()` filling Workforce's routines and the two options on `harnesses()` |
| **Because** | A kit can only fill a slot of a kit it requires, and a required kit has to be installed. An app with no coding tasks would need `harnesses()`, the coding kit, just to hear GitHub, and we'd add three slots |
| **Locks in** | `routines.providers`, `onPullRequestRecorded` and `replies` stay options. The values now come from `@flow-state-dev/github`, and `harness-manager` never imports it |

![Who connects GitHub to the rest: the app, chosen, beside the GitHub kit doing it all. Decides it: an app with no coding tasks. Price: the same provider is written in three places](figures/d2-app-passes.svg)

It comes down to the app with no coding tasks, which shouldn't have to install the coding kit.

**What would change my mind:** the next set, when the rest of GitHub leaves `harness-manager`.

## Decided, not asked

**The new package**

- **`github()` requires `workforce()`** and fills the slot under the key `github`. Leaving Workforce out,
  listing `github()` twice, or using that key yourself is refused at start, as for any kit. Order in the list
  doesn't matter.
- **No cycle.** `github` depends on `core` and `workforce`. `scripts/validate-package-boundaries.mjs` stops
  Workforce importing it back, and Workforce's tests don't either.
- **`/internal` gains nine names, and no more:** `operatorLinked`, `parseCommentLink`, `prKey`,
  `typedMessageOf`, `installationPolling`, `pollingOn`, the screen's saved name, and the types
  `CommentLink` and `IndexEntry`. The rest is already public. The eight GitHub names it has now go:
  only the folder and its tests use them.
- **The code that reads checks isn't exported.** FIX-3483 uses it inside the package. The parts of the old
  workstream's test that cover it are rewritten to call it.
- **Tests follow the code.** Workforce's shared test host uses GitHub's follow, so it gets a small stand-in,
  and the general tests stay.

**What's refused**

- **`workforce({ github })`** stops the start with: *`github` is gone: install `@flow-state-dev/github`
  and list `github({ … })` beside `workforce()`.*
- **Old imports get no alias**, the rule before 1.0. The app fails to load, naming the missing import. The
  changeset lists the 31 names that move and the four that are gone.
- **`followPullRequest({ workstream })`** is refused by name, as `allow` is. Ignored, reviews would stop silently.

**The workstreams package**

- **It's kept off npm** by `"private": true` and `NEVER_PUBLISH` in `scripts/validate-publish-set.mjs`.
  `workforce` and `workstation` drop it in the same change. `goals/package.json` keeps it.
- **It may be on npm already.** Version 0.1.0 was prepared on December 24, and that publishing run was
  cancelled (`17c9ba622e`). The repository doesn't say what followed, so the builder checks npm. If it's
  there, it stays and gets no more versions. If not, the next release would publish it, so this merges first.
- **An app that had turned the old reviewer on** has follows saved for a flow that's gone. Polling tries each
  event three times, gives up, and ends the follow with the pull request. The task's own follow isn't
  affected. Old progress entries stay unread.
- **Two goals keep using it:** `workstream-kit/opens-by-key-to-a-checked-done`, and
  `workstation-lab/a-workgroup-talks-on-its-own-board`, which installs it itself and runs again here.

**Around the change**

- **Docs wait for the release**, though the epic says the same change. CI refuses user docs in a code change.
- **The changeset** covers `github`, `workforce` and `workstation`, each a `minor`. It can't name
  `workstreams`: a private package in one stops the whole release.
- **Contributor files change with the code:** `CLAUDE.md`, `mechanisms.yaml`, `webhook-transport.md`, and
  two exemptions in `glossary.mjs` that name the old paths.
- **Files others are changing too:** `packages/workstation/host.mts`, `packages/harness-manager/src/kit/`
  (comments only, here), `mechanisms.yaml` and `glossary.mjs`. This starts after the landing-place work merges.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Keep the old names working from Workforce | Workforce would need the GitHub package, which needs Workforce |
| Delete the old-follow check | An old follow could let through senders it should refuse |
| Move the GitHub link reader too | Workforce keeps those links as it files a task, so it would need a slot |

## Analysis

A fresh-eyes review, once over all four phase 1 specs together: 2026-12-30, against main `359ee79d0a`.
It read the code and ran nothing. **Sound, with small wording changes.**

| Objective | Verdict |
|---|---|
| Reuse | The `flows` slot takes GitHub's flow as it is, with no cycle |
| Prior art | Not searched on the web. The comparison is with what this repository already has: the harness package fills that slot the same way |
| Other shapes | A slot for the harness options was weighed and dropped (D2) |
| New factors | The next npm release. A private package in a changeset stops it, so the order matters |
| Necessity | Needed before any item: without it, work items would bring GitHub along |
| Ergonomics | One package and one line for an app that uses GitHub. An old setting is refused by name |
| Concerns | Whether workstreams 0.1.0 is on npm, and the count of 31 moved names, weren't checked. The builder checks both |

## How it got here

- **Draft** from the epic's decision 11. In the code, the slot for GitHub's flow already exists (D1), and
  a kit can't fill one that may not be installed (D2).

## Notes from review

None yet.

**Open: none.**
