# FIX-3025 · Teammates Alpha: finish what is left, and stop re-fixing what shipped

**Spec** · [Decisions](DECISIONS.md)

## Three teams, before and after

| A team that… | Today | After this epic |
|---|---|---|
| **finds Teammates in the public repository and wants to try it on its own code** | Clones it, runs `pnpm --filter @flow-state-dev/teammates dev`, and gets a lab whose README points the work at *this* repository. Nothing says which settings an outsider must set, and nobody has run that path end to end | Follows one Run it path that is proven by a closure run from a fresh clone against another repository, with each of the three harnesses |
| **runs a coding harness in Teammates** | The run shares the machine with the app. Every HTTP caller is the operator (`resolvePrincipal` returns the configured user), so a run can approve its own work or speak as the operator over loopback ([FIX-2882](https://linear.app/fixpoint-labs/issue/FIX-2882)) | Operator-only actions need a credential issued per host start that the run doesn't hold. The same call from inside a run is refused |
| **reviews a coding task's work** | Reviews it through three surfaces that were reshaped by nine issues in four days. *Close task now* is drawn but never reaches the server ([#5991](https://github.com/fixpoint-labs/flow-state-dev/pull/5991)). Done and Request changes sit side by side even after you type a note ([FIX-3032](https://linear.app/fixpoint-labs/issue/FIX-3032)). A filer's message into a running task reads like the agent's own words ([FIX-3033](https://linear.app/fixpoint-labs/issue/FIX-3033)). A pull request merged after its task ended still reads open ([FIX-2990](https://linear.app/fixpoint-labs/issue/FIX-2990)) | Every button on the review does what it says. The foot offers one action: Done with an empty note, Request changes once you type, the same on the feed card and the popup. A message sent into a running task is a collapsed line naming who sent it. No surface's role changes. A recorded PR's state and title are read again from GitHub, so neither the Pull Requests tab nor a task's PR badge calls a merged PR open ([D4](DECISIONS.md#d4)) |

**Why now.** The epic was opened on Nov 30 over work already in flight. Linear shows 22 of its 29
children done, and three more are merged on `main` (FIX-3001, FIX-3002, and FIX-3007 via #5928 on Dec 1). What is left is small, but the last four days show a pattern worth
stopping: a shape shipped, then corrected within hours (FIX-3027 → FIX-3029), a button shipped
that the app never wires (FIX-3023 → #5991), and Linear saying two merged fixes are still
backlog. This spec takes stock once, settles what is left, and fixes the rules the rest obeys.

## The goal, and how we'll know it's met

**Someone who isn't us can clone the repository, point Teammates at their own repository, and
take one coding task from a conversation to a merged pull request with any of the three
harnesses, and a run that doesn't hold the operator's credential can't act as them while it
does.** A run that can read the user's own files can still lift that credential. Today that is
Cursor, whose sandbox is off, and the README says so in plain words (D3).

How we'll know: the closure issue runs that path from one fresh clone and install, on a scratch
repository that is not flow-state-dev, once per harness, and checks each step below. It builds on
the existing closure goals under `goals/` rather than a one-off script. It is the lead
measure: the epic wraps when the closure run passes, not when the children close.

```mermaid
flowchart LR
  A[Fresh clone, own repo] --> B[Ask a teammate for a change]
  B --> C[Coding task runs: Claude Code, Codex, Cursor]
  C --> D[Run calls an operator route on loopback without the credential: refused]
  C --> E[Feed receipt: PR link, summary, check counts]
  E --> F[Done or Close task now, and it lands]
  F --> G[PR merges: the Pull Requests tab says merged and the task's badge goes away]
```

## What's in the box

![The box: nine children and a closure run](figures/end-state.svg)

1. **Operator credential** ([FIX-2882](https://linear.app/fixpoint-labs/issue/FIX-2882)). The one
   real remaining piece: a per-start operator resolver in `@flow-state-dev/node`, built on the
   engine's existing secret auth, wired into Teammates. Needs its own issue spec ([D3](DECISIONS.md#d3)).
2. **One action on the review foot** ([FIX-3032](https://linear.app/fixpoint-labs/issue/FIX-3032)):
   Done while the note is empty, Request changes once it has text, on the feed card and the popup
   alike. A failed check's fix is a chip that fills the box, not a prefill. Your ask, filed Dec 1.
3. **Review loose ends** ([FIX-3035](https://linear.app/fixpoint-labs/issue/FIX-3035)), one bug issue: wire *Close task now* (#5991, ready), drop the second
   *Checks* heading in the receipt's open fold, and settle
   [#5809](https://github.com/fixpoint-labs/flow-state-dev/pull/5809) (clocks that tick on idle
   tasks), which conflicts with `main` and is probably superseded by FIX-2999 / FIX-3000.
4. **A simpler Pull Requests tab** ([FIX-3031](https://linear.app/fixpoint-labs/issue/FIX-3031)):
   no *waiting on you* on PRs, merged and closed folded, 10 at a time, and a `#NNNN` badge on each
   task with an open PR. Your ask, filed Dec 1. The Tasks tab's needs-you badge is FIX-3034's, not this one's.
5. **PR state and title read again from GitHub**
   ([FIX-2990](https://linear.app/fixpoint-labs/issue/FIX-2990)), so that tab and those badges are
   true ([D4](DECISIONS.md#d4)).
6. **A message sent into a running task names its sender**
   ([FIX-3033](https://linear.app/fixpoint-labs/issue/FIX-3033)): a filer's or the board's message
   in the task dialog is a collapsed line with who sent it and a one-line preview. Your ask, filed Dec 1.
7. **One quiet needs-you signal** ([FIX-3034](https://linear.app/fixpoint-labs/issue/FIX-3034)): no
   yellow notch and no wait text when it opens; a yellow dot on the *Waiting on You* title and its
   task cards ([D9](DECISIONS.md#d9)); the sidebar keeps its mark with a readable line. The
   conversation's card is unchanged. Your ask, filed Dec 1.
8. **The conversation's result card names its PR**
   ([FIX-3039](https://linear.app/fixpoint-labs/issue/FIX-3039), [D10](DECISIONS.md#d10)): a
   finished coding task shows `PR #N · state` even when collapsed, and every collapsible message
   line has a chevron that turns with its state. Your ask, Dec 1.
9. **Delegates are real rows** ([FIX-3044](https://linear.app/fixpoint-labs/issue/FIX-3044),
   [D10](DECISIONS.md#d10)), a bug: the sidebar's Delegates section moves workers with no
   delegates of their own into it as the same rows the Team list draws, instead of a second,
   static list. Hidden when empty.
10. **Closure run** ([FIX-3036](https://linear.app/fixpoint-labs/issue/FIX-3036), [D1](DECISIONS.md#d1)), plus the README's Run it section made true for an
   outsider.

**Docs:** the Teammates README is a lab README, changed in the same PRs. No `apps/docs` page.

## The set · as of 2026-12-01

| Issue | What it does | State | Spec |
|---|---|---|---|
| [FIX-2882](https://linear.app/fixpoint-labs/issue/FIX-2882) | Operator-only routes need a per-start credential a run doesn't hold | Backlog | Issue spec first |
| [FIX-3032](https://linear.app/fixpoint-labs/issue/FIX-3032) | Review foot shows one action; a check's fix is a chip | Backlog | None: the issue fixes the shape ([D8](DECISIONS.md#d8)) |
| [FIX-3033](https://linear.app/fixpoint-labs/issue/FIX-3033) | A filer's or the board's message in a task dialog is a collapsed line naming the sender | Backlog | None: the issue fixes the shape ([D8](DECISIONS.md#d8)) |
| [FIX-3031](https://linear.app/fixpoint-labs/issue/FIX-3031) | Pull Requests tab simplified; open-PR badges on tasks | Backlog | None: the issue fixes the shape |
| [FIX-2990](https://linear.app/fixpoint-labs/issue/FIX-2990) | Recorded PRs' state and title read again from GitHub and written back | Rebuild from #5872 | None: D4 settles the approach |
| [FIX-3034](https://linear.app/fixpoint-labs/issue/FIX-3034) | One quiet needs-you signal: notch stays neutral, dots on the waiting section and its cards | Backlog | None: the issue fixes the shape |
| [FIX-3035](https://linear.app/fixpoint-labs/issue/FIX-3035) | Review loose ends: #5991, the double heading, #5809 | Backlog | None (bug) |
| [FIX-3039](https://linear.app/fixpoint-labs/issue/FIX-3039) | Result card names its PR; message lines get a chevron that turns | Backlog | None: D10 fixes the shape |
| [FIX-3044](https://linear.app/fixpoint-labs/issue/FIX-3044) | Delegates section holds the real rows of workers with no delegates | Backlog | None (bug) |
| [FIX-3036](https://linear.app/fixpoint-labs/issue/FIX-3036) | Alpha closure run: the goal check above, three harnesses, fresh clone | Backlog | None |

Done and not reopened: FIX-2893, 2976–2978, 2983–2986, 2988, 2989, 2999, 3000, 3004, 3008,
3018–3023, 3027, 3029. FIX-3007 merged as [#5928](https://github.com/fixpoint-labs/flow-state-dev/pull/5928) on Dec 1, which settled D2. Also done on `main` though Linear says Backlog: FIX-3001
([#5916](https://github.com/fixpoint-labs/flow-state-dev/pull/5916)) and FIX-3002
([#5910](https://github.com/fixpoint-labs/flow-state-dev/pull/5910)).

## How the issues flow into each other

```mermaid
flowchart TD
  X2882[FIX-2882 operator credential] --> CL[FIX-3036 closure run]
  X3032[FIX-3032 one review action] --> CL
  X3033[FIX-3033 sender line] --> CL
  X3034[FIX-3034 one needs-you signal] --> CL
  LE -.->|Close task now wired first| X3032
  LE[FIX-3035 review loose ends] --> CL
  X3031[FIX-3031 PRs tab and badges] --> CL
  X3031 -.-|Tasks badge: FIX-3034 owns it| X3034
  X2990[FIX-2990 PR re-read] --> CL
  X2990 -.->|badges are true once it lands| X3031
  X3039[FIX-3039 result card names its PR] --> CL
  X2990 -.->|PR state it draws| X3039
  X3033 -.->|withBrief changed first| X3039
  X3044[FIX-3044 delegates are real rows] --> CL
  X3034 -.-|WorkersList| X3044
  X2687[FIX-2687 env secrets, epic FIX-2689]:::input -.-> CL
  X2440[FIX-2440 access setting, merged]:::input -.-> X2882
  classDef input stroke-dasharray: 5 5
```

The nine children build in parallel, with three orders: the loose ends (FIX-3035) merge before FIX-3032, which keeps *Close task now* beside its control; FIX-3039 starts after FIX-2990 and FIX-3033 merge, since it draws the state FIX-2990 keeps true and rewrites the chevron FIX-3033's `withBrief` uses. FIX-3031 can merge first: until FIX-2990 lands, a stale record keeps a badge, which its PR says. The closure run waits for all nine.

## What stays as it is

- **The three review surfaces.** The feed card is a receipt (FIX-3029), the popup is the full
  review (FIX-3019, FIX-3023), the panel card is a line (FIX-2989, FIX-2999). Their roles don't change
  ([ER-1](DECISIONS.md#who-owns-what)). Two changes inside them, both your asks: FIX-3032's foot,
  built once and used by both feet ([D8](DECISIONS.md#d8)), and FIX-3034's dot on a waiting task's
  panel card ([D9](DECISIONS.md#d9)).
- **Shift Manager, the Claude Code-style lab, Kitchen Sink.** Each adopts FIX-2882's resolver in
  its own follow-up issue, outside this epic.
- **Out of this alpha:** the PR feedback loop
  ([FIX-2955](https://linear.app/fixpoint-labs/issue/FIX-2955)), which keeps comment delivery and in-app PR actions ([D4](DECISIONS.md#d4)), several teams in the sidebar
  ([FIX-2917](https://linear.app/fixpoint-labs/issue/FIX-2917)), the service-woken tool fence
  ([FIX-2686](https://linear.app/fixpoint-labs/issue/FIX-2686)), npm publishing, and before/after
  screenshots on a UI run's review ([FIX-3045](https://linear.app/fixpoint-labs/issue/FIX-3045),
  [D10](DECISIONS.md#d10)).

## What's already here, and the debt

| Already here | What the set does with it |
|---|---|
| `harness-manager/browser` review reader (`reviewRounds`, `latestReviewStop`, `runReport`) | **Builds on.** No child adds a second parser ([ER-2](DECISIONS.md#who-owns-what)) |
| The `access` setting on the place (FIX-2440) | **Leaves alone.** Teammates runs Codex `contained` and Claude Code and Cursor unset. It is the only fence against a run that reads the user's files, and this epic doesn't change it ([D3](DECISIONS.md#d3)) |
| The engine's secret auth (`createBearerSecretPrincipalResolver`, `constant-time`, `pickPrincipalResolver`) and node's `bind-guard` | **Deepens**, in FIX-2882: one module owns who the operator is on this host, and the docs stop treating loopback as trusted. The bind guard's own check moves to FIX-3043 |
| FIX-2840's hire that lands at once on your turn | **Amended** by [D2](DECISIONS.md#d2), merged in #5928: a hire waits for approval like a fire |
| Two review feet (`ReviewFooter` in the popup, `ReviewAnswers` / `Reply` on the feed card) | **Folds** into one foot control both use, in FIX-3032 (ER-3) |
| The conversation's collapsed message lines (`SentLine`, `ReceivedLine` in `workforce-lines.tsx`) | **Builds on** in FIX-3033: a filer's or the board's message draws through the same line |

| The debt | |
|---|---|
| **Removes** | The dead *Close task now* path, the second heading, the second primary button on the review foot, the *Message from the task's filer:* paragraph in a task dialog, #5809's conflicting branch, the "every caller is the operator" principal, and the "loopback is trusted" premise |
| **Adds** | Two mechanisms. The per-start operator resolver and its credential exchange (picked by FIX-2882's spec), a guess of a few hundred lines. A re-read of recorded PRs from GitHub (FIX-2990); #5872 was +684 with tests |
| **Leaves** | Registry copies of `run-report`, `run-checks` and `review-hold` in five apps (by design of the registry); the Linear drift on FIX-3001 and FIX-3002, which you can close in two clicks |

**Net: up by two mechanisms.** One replaces a trust assumption rather than sitting beside it; the other makes a record that goes stale tell the truth. Three UI paths that lied stop lying.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met):** an outsider, own repository, three
harnesses, and a run that can't act as them. If wrong: we call it shipped while the first
outside user hits the operator hole or a README that only works here.

1. **[D1](DECISIONS.md#d1) · Alpha means clone and run, proven by a closure run.** No npm package.
   If wrong: alpha users we wanted on `npx` don't come, and that is a separate packaging issue.
2. **[D3](DECISIONS.md#d3) · FIX-2882 blocks the alpha, and its limit is stated rather than closed.**
   A run without the credential can't act as you. A sandbox-off run that can read your files
   (Cursor, the default) still can. If wrong: an outside user runs Cursor on an untrusted
   repository, believes they are protected, and isn't.
3. **[D4](DECISIONS.md#d4) · FIX-2990 stays in this epic as a re-read of PR state and title,
   rebuilt from your closed #5872.** FIX-3031's task badges make a stale record visible on every
   task, and you saw #5872 itself listed as open. It reads; it never wakes a task. If wrong: you
   closed #5872 for a reason this spec doesn't know, and the rebuild repeats it.

**Open: none.** Engineering calls are in [DECISIONS.md](DECISIONS.md).

Epic · 9 issues + closure · Teammates · Goal: the first public Teammates
