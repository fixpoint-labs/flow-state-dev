# FIX-3025 · Teammates Alpha: finish what is left, and stop re-fixing what shipped

**Spec** · [Decisions](DECISIONS.md)

## Three teams, before and after

| A team that… | Today | After this epic |
|---|---|---|
| **finds Teammates in the public repository and wants to try it on its own code** | Clones it, runs `pnpm --filter @flow-state-dev/teammates dev`, and gets a lab whose README points the work at *this* repository. Nothing says which settings an outsider must set, and nobody has run that path end to end | Follows one Run it path that is proven by a closure run from a fresh clone against another repository, with each of the three harnesses |
| **runs a coding harness in Teammates** | The run shares the machine with the app. Every HTTP caller is the operator (`resolvePrincipal` returns the configured user), so a run can approve its own work or speak as the operator over loopback ([FIX-2882](https://linear.app/fixpoint-labs/issue/FIX-2882)) | Operator-only actions need a credential issued per host start that the run doesn't hold. The same call from inside a run is refused |
| **reviews a coding task's work** | Reviews it through three surfaces that were reshaped by nine issues in four days. *Close task now* is drawn but never reaches the server ([#5991](https://github.com/fixpoint-labs/flow-state-dev/pull/5991)). A pull request merged after its task ended still reads open ([FIX-2990](https://linear.app/fixpoint-labs/issue/FIX-2990)) | Every button on the review does what it says. A pull request's state is current wherever it is drawn. Nothing about the review surfaces is reshaped again in this epic |

**Why now.** The epic was opened on Nov 30 over work already in flight. Linear shows 22 of its 27
children done, and two more are merged on `main`. What is left is small, but the last four days show a pattern worth
stopping: a shape shipped, then corrected within hours (FIX-3027 → FIX-3029), a button shipped
that the app never wires (FIX-3023 → #5991), and Linear saying two merged fixes are still
backlog. This spec takes stock once, settles what is left, and fixes the rules the rest obeys.

## The goal, and how we'll know it's met

**Someone who isn't us can clone the repository, point Teammates at their own repository, and
take one coding task from a conversation to a merged pull request with any of the three
harnesses, and a run can't act as them while it does.**

How we'll know: the closure issue runs that path from one fresh clone and install, on a scratch
repository that is not flow-state-dev, once per harness, and checks each step below. It builds on
the existing closure goals under `goals/` rather than a one-off script. It is the lead
measure: the epic wraps when the closure run passes, not when the children close.

```mermaid
flowchart LR
  A[Fresh clone, own repo] --> B[Ask a teammate for a change]
  B --> C[Coding task runs: Claude Code, Codex, Cursor]
  C --> D[Run calls an operator route on loopback: refused]
  C --> E[Feed receipt: PR link, summary, check counts]
  E --> F[Done or Close task now, and it lands]
  F --> G[PR merges on GitHub: Pull Requests tab says merged]
```

## What's in the box

![The box: four children and a closure run](figures/end-state.svg)

1. **Operator credential** ([FIX-2882](https://linear.app/fixpoint-labs/issue/FIX-2882)). The one
   real remaining piece. Needs its own issue spec ([D3](DECISIONS.md#d3)).
2. **Edited workers keep their file's grants, and hiring waits for your yes**
   ([FIX-3007](https://linear.app/fixpoint-labs/issue/FIX-3007), PR
   [#5928](https://github.com/fixpoint-labs/flow-state-dev/pull/5928), built, CI red, 79 commits
   behind). Carries a product change ([D2](DECISIONS.md#d2)).
3. **Pull request state after the task ends** ([FIX-2990](https://linear.app/fixpoint-labs/issue/FIX-2990)).
   Its PR, #5872, was closed without merging on Nov 30; the bug is still on `main`
   ([D4](DECISIONS.md#d4)).
4. **Review loose ends**, one bug issue: wire *Close task now* (#5991, ready), drop the second
   *Checks* heading in the receipt's open fold, and settle
   [#5809](https://github.com/fixpoint-labs/flow-state-dev/pull/5809) (clocks that tick on idle
   tasks), which conflicts with `main` and is probably superseded by FIX-2999 / FIX-3000.
5. **Closure run** ([D1](DECISIONS.md#d1)), plus the README's Run it section made true for an
   outsider.

**Docs:** the Teammates README is a lab README, changed in the same PRs. No `apps/docs` page.

## The set · as of 2026-12-01

| Issue | What it does | State | Spec |
|---|---|---|---|
| [FIX-2882](https://linear.app/fixpoint-labs/issue/FIX-2882) | Operator-only routes need a per-start credential a run doesn't hold | Backlog | Issue spec first |
| [FIX-3007](https://linear.app/fixpoint-labs/issue/FIX-3007) | Copies of standard workers read the file's grants; hire waits for approval; chat teammates can hire | [#5928](https://github.com/fixpoint-labs/flow-state-dev/pull/5928), CI red | None: D2 settles the product call |
| [FIX-2990](https://linear.app/fixpoint-labs/issue/FIX-2990) | A failed or cancelled task's PR still records its merge or close | PR closed; rebuild | None: D4 settles the approach |
| `FIX-XXX · review loose ends` | #5991, the double heading, #5809 | To file | None (bug) |
| `FIX-XXX · alpha closure run` | The goal check above, three harnesses, fresh clone | To file | None |

Done and not reopened: FIX-2893, 2976–2978, 2983–2986, 2988, 2989, 2999, 3000, 3004, 3008,
3018–3023, 3027, 3029. Also done on `main` though Linear says Backlog: FIX-3001
([#5916](https://github.com/fixpoint-labs/flow-state-dev/pull/5916)) and FIX-3002
([#5910](https://github.com/fixpoint-labs/flow-state-dev/pull/5910)).

## How the issues flow into each other

```mermaid
flowchart TD
  X2882[FIX-2882 operator credential] --> CL[FIX-XXX closure run]
  X3007[FIX-3007 #5928] --> CL
  X2990[FIX-2990 follow until ended] --> CL
  LE[FIX-XXX review loose ends] --> CL
  X2687[FIX-2687 env secrets, epic FIX-2689]:::input -.-> CL
  X2440[FIX-2440 access setting, merged]:::input -.-> X2882
  classDef input stroke-dasharray: 5 5
```

The four children are independent and run in parallel. The closure run waits for all four.

## What stays as it is

- **The three review surfaces.** The feed card is a receipt (FIX-3029), the popup is the full
  review (FIX-3019, FIX-3023), the panel card is a line (FIX-2989, FIX-2999). This epic changes
  none of their shapes ([ER-1](DECISIONS.md#who-owns-what)).
- **Shift Manager, the Claude Code-style lab, Kitchen Sink.** They gain the shared host piece
  FIX-2882 builds and nothing else here.
- **Out of this alpha:** the PR feedback loop
  ([FIX-2955](https://linear.app/fixpoint-labs/issue/FIX-2955)), several teams in the sidebar
  ([FIX-2917](https://linear.app/fixpoint-labs/issue/FIX-2917)), the service-woken tool fence
  ([FIX-2686](https://linear.app/fixpoint-labs/issue/FIX-2686)), and npm publishing.

## What's already here, and the debt

| Already here | What the set does with it |
|---|---|
| `harness-manager/browser` review reader (`reviewRounds`, `latestReviewStop`, `runReport`) | **Builds on.** No child adds a second parser ([ER-2](DECISIONS.md#who-owns-what)) |
| The `access` setting on the place (FIX-2440) | **Leaves alone.** Teammates sets none, so each harness runs as before; FIX-2882 does not lean on it ([D3](DECISIONS.md#d3)) |
| The PR follow, which already outlives a completed task (FIX-3008, FIX-3022) | **Extends**, in FIX-2990: a failed or cancelled task's PR still records its merge or close |
| FIX-2840's hire that lands at once on your turn | **Amended** by [D2](DECISIONS.md#d2): a hire waits for approval like a fire |

| The debt | |
|---|---|
| **Removes** | The dead *Close task now* path, the second heading, #5809's conflicting branch, and the "every caller is the operator" principal |
| **Adds** | One per-start operator credential in a shared host piece; a PR state follow for failed and cancelled tasks |
| **Leaves** | Registry copies of `run-report`, `run-checks` and `review-hold` in five apps (by design of the registry); the Linear drift on FIX-3001 and FIX-3002, which you can close in two clicks |

**Net: flat on code, down on surprises.** No new surface; two buttons and one tab that lied stop lying.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met):** an outsider, own repository, three
harnesses, and a run that can't act as them. If wrong: we call it shipped while the first
outside user hits the operator hole or a README that only works here.

1. **[D1](DECISIONS.md#d1) · Alpha means clone and run, proven by a closure run.** No npm package.
   If wrong: alpha users we wanted on `npx` don't come, and that is a separate packaging issue.
2. **[D2](DECISIONS.md#d2) · Hiring from a conversation waits for your yes, and every chat
   teammate can hire.** If wrong: one extra click per hire, undone by reverting one check.
3. **[D3](DECISIONS.md#d3) · FIX-2882 blocks the alpha.** If wrong: we spend its spec and build
   on a lab most users run alone.
4. **[D4](DECISIONS.md#d4) · FIX-2990 is rebuilt on the server: a failed task's PR still records its merge.** If wrong: you closed
   #5872 to drop the bug from this epic, and I rebuild something you didn't want.

**Open: none.** Engineering calls are in [DECISIONS.md](DECISIONS.md).

Epic · 4 issues + closure · Teammates · Goal: the first public Teammates
