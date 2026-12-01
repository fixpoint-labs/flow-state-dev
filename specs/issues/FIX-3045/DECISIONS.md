# FIX-3045 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Three decisions are
the sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3045"] --> D1["D1 · the project's command takes them<br/>head in the checkout · base in a clean copy"]
  D1 -.->|"rejected"| X1["the agent takes them<br/>it shows what it meant to build"]
  I --> D2["D2 · kept in the user's own files<br/>one new generic core call"]
  D2 -.->|"rejected"| X2["committed to the branch or a PR comment<br/>ships in the PR or needs a PR"]
  I --> D3["D3 · card shows the first changed pair<br/>Open review shows all"]
  D3 -.->|"rejected"| X3["a folded line on the card<br/>the miss stays one click away"]
  I -.->|"split out"| S["b · judge line on the card · c · comment count with FIX-2962"]
```

Solid edges are what you're signing. Dashed edges lost or moved out, and the label says why.

<a name="d1"></a>
## D1 · The project's own command takes the screenshots, at the head in the run's checkout and at the base in a clean copy of its commit, after the checks pass

| | |
|---|---|
| **Instead of** | The coding agent takes screenshots and attaches them to its report |
| **Because** | The miss this issue answers is a run describing its intent instead of its result. Pictures the agent chooses and frames repeat that miss. A command the project owns runs the same screens at the base and the head, so the pair shows the change whether the agent noticed it or not. It is not tamper-proof: the command is the repository's own script, which the agent can edit (the same limit `commandCheck` states). The pictures are evidence for a person, not a grader the agent can't reach; a reviewer sees the command's files in the diff like any other. The base is never rendered by moving the agent's checkout: a cut-off restore would leave the review reading the wrong commits |
| **Locks in** | A contract each project's command meets: it prepares its own tree, then writes PNGs into `FSD_SCREENSHOTS_DIR`, one per screen, the same names at base and head. Every capture pays for a base build (install from a warm store, plus the app's build). A project sees nothing until someone writes that command, and the names `screenshots` and `FSD_SCREENSHOTS_DIR` become public |

![D1: who takes the screenshots. Chosen: the project's own command, at base and head. Instead of: the agent. Decides it: an independent view of the result. Price: each project writes a command. Locks in a command contract; flips if projects can't write one](figures/d1-who-captures.svg)

It comes down to independence: agent screenshots show what it meant, which is how #5999 passed.

**What would change my mind:** most projects can't produce a screenshot command (no way to start
the app headless). Then agent screenshots, labelled as the agent's, are better than none.

<a name="d2"></a>
## D2 · Images are kept in the user's own files, through one new generic core call

| | |
|---|---|
| **Instead of** | Committing the images to the run's branch, or posting them on the PR |
| **Because** | A review exists before any PR does, and a run without a PR has nowhere to post. Committed images ship in the PR: Codex's turn images were moved out of the checkout for that reason. The user's file store already serves images inline to their own browser, with an owner and a size limit |
| **Locks in** | Core gains a generic way for a block to keep bytes it made in the running user's files (no review or task noun in it). On a board kept per organization the running user is the run's starter, so other members can't load the images; an org owner for files does not exist today and would be its own change. No lifecycle deletes kept files today, so every review round with UI changes adds images until a cleanup lands |

![D2: where the images live. Chosen: the user's own files. Instead of: the run's branch or the PR. Decides it: a review with no PR still has them, and nothing ships in the PR. Price: a new core call and storage that grows. Locks in uncapped storage until cleanup; flips if a host has no file store](figures/d2-where-kept.svg)

It comes down to the PR: a branch or comment either ships the images or needs a PR first.

<a name="d3"></a>
## D3 · The card shows the first changed pair; Open review shows them all

| | |
|---|---|
| **Instead of** | A folded "Screenshots: 2 changed" line on the card that opens to the images |
| **Because** | The whole complaint is that the card hid the problem. A picture you must click to see is the same as Open review. One pair keeps the receipt compact (FIX-3029); the rest wait behind Open review |
| **Locks in** | The feed receipt grows by one thumbnail pair, under What changed and above the checks count, on every run that changed a screenshot path. Unchanged screens appear only in Open review |

![D3: what the card shows. Chosen: the first changed pair, visible. Instead of: a folded line. Decides it: seeing the change without a click. Price: a taller card on UI runs. Locks in a picture in the receipt; flips if thumbnails are too small to judge](figures/d3-card-shows.svg)

It comes down to the click: a folded line hides the miss the same way the card does today.

## Decided, not asked

- **Evidence, never a gate.** A command that fails, times out or writes nothing leaves the
  verdict alone; the review says "No screenshots: <why>". The capture runs after the checks pass,
  so a run sent back gets none.
- **Only when a changed file matches `paths`.** Matched against the run's diff file list
  (`readRunDiff`, which the review already reads); `runChangedFiles` only says yes or no. No match,
  no command.
- **Before is taken in a clean copy of the base commit**: `git archive <base>` unpacked under the
  user's private temp root, removed when the capture ends. Nothing is registered in git, so
  `git worktree list`, `fsdev worktrees` and `wt:prune` never see it, and a killed capture leaves
  only a temp folder. The agent's checkout, its HEAD and what the review reads after
  the check are never moved. The capture has its own time budget inside the done check's, so a
  slow build ends the capture with "No screenshots: timed out", never the attempt. The capture is an option on `commandCheck`, so it runs only after the commands
  pass, by construction. Its bound is its own `screenshots.timeoutMs`, which `commandCheck` adds to
  `doneWhen.timeoutMs` after the commands' `timeoutMs`, so the checks keep their budget. A host passes
  that sum to `harnessDrainBudgetMs({ doneTimeoutMs })` (the coder kit reads it from the mode), so it
  joins the drain budget of every run on a host that names screenshots, UI or not; a host that names
  none pays nothing. A run at start is never photographed: that would cost every run, UI or not.
- **The folder is outside the checkout**, under the user's private temp root as Codex's turn
  images are, and goes when the capture ends. Nothing can be committed by accident.
- **Pairs match by file name.** Byte-identical pairs are "unchanged"; the command freezes clocks
  and seeds so an untouched screen is identical (the lab's script does). A name only at the head is
  a new screen; only at the base, a removed one. A cap on the number of screens and the
  contracts' attachment size limit apply; past the cap the review says how many were left out.
- **Layers.** Core gets the bytes-keeping call on the existing user attachment seam, on
  `core/internal`, with no task, run or review word. Engine implements it beside `keep`. The
  `commandCheck` option and the review field live in `harness-manager`; the setting in `workforce` projects
  and the coder kit; the pair component in the `ui` registry; the drawing in Teammates. Shift
  Manager's copies sync if they copy the component, and draw nothing new.
- **The review's data carries references only**, never bytes (BP-042). `reviewDetail` reads
  them; a review stored before this field reads as none (BP-030).
- **The Teammates lab gets a `screenshots` script** that boots the lab the way its goals do,
  seeds a conversation with a waiting review, and photographs named screens (sidebar,
  conversation, review card, Open review). Jake's flow-state-dev project names it in its settings.

## Considered and dropped

| Alternative | Why not |
|---|---|
| The agent takes the screenshots (D1) | Not independent, see D1. It also depends on each harness having a browser |
| A sibling mode wrapper beside `commandCheck` | The first draft. Either order composes and type-checks, so "after the checks pass" would rest on the host, and it adds a second time bound. Folded in review |
| The framework boots the app from a declared `PreviewBoot` and photographs listed paths | Projects would write config, not a script, which answers D1's flip condition. It puts Chromium in a framework package and needs seeded state passed through the boot. Worth it when a second project wants screenshots; not for the first |
| Capture after settlement, outside the claim | No drain cost and clean trees. Needs a path that updates a review's data after it is asked, which doesn't exist |
| Before at run start, after at the end | Simpler, and no checkout move. It photographs every run, UI or not, and a screenshot command can take a minute |
| Moving the run's own checkout to the base and back | No second install. A restore cut off by the done check's deadline leaves HEAD at the base, so the review and the landing read zero commits, and the attempt fails; "before" also runs on the head's installed dependencies and builds. Dropped after analysis |
| Screenshots inside the run report text | The report is read from the agent's answer (FIX-3019 D1). Images the system took don't belong in text the agent wrote |
| A pixel diff that grades the change | A grader needs a baseline of what is right. A person looking is the check this issue asks for |
| Folding (b) and (c) into this issue | (b) is the judge's existing verdict on one more surface; (c) needs the review-thread record FIX-2958/FIX-2959 build for FIX-2962. Both are small once their sources land, and neither shares code with the capture |

## Analysis

2026-12-01 · watermark 2026-12-01 (issue filed) · **Right goal; one mechanism changed** (folded).

1. **Reuse** — every *Adds* item extends or composes an existing piece (`commandCheck`,
   `keepAttachmentsForUser`, `checks`, the lab's boot); none is a second mechanism for a job. See
   [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art** — Chromatic, Argos, Percy and Playwright's `toHaveScreenshot` capture each
   commit in a clean build, never the author's pictures and never by re-rendering the base inside
   the author's tree. Confirms D1, and moved "before" out of the agent's checkout.
3. **Other shapes** — agent screenshots and before-at-start, both in *Considered and dropped*.
4. **New factors** — FIX-3030 (judge advisory) and FIX-2962 (review feedback record) took (b)
   and (c) out of scope. PR #6015 (FIX-3032) edits the same card files; the build lands after it.
5. **Necessity** — earns its place: #5999 shipped a wrong UI past the card.
6. **Ergonomics** — one setting and a command with a short contract. The setting's shape differs
   from `checks` (a list of commands with paths); noted for the implementer.
7. **Concerns** — **folded:** moving the agent's checkout to the base risked a cut-off restore
   (`manager.ts` done-check deadline); "before" now uses a clean copy of the base. **Folded:** "taken by
   the system" overstated independence, since the agent can edit the command; the spec now states
   the weaker guarantee, as `commandCheck` does. **Fixed:** changed paths come from the run's diff, not `runChangedFiles`; the debt
   lists every added piece. **Recorded:** storage growth.

## How it got here

- **Draft** — framed as an independent view of what a run did to the screens; a project-owned
  capture wrapper beside `commandCheck`, images kept in the user's files, one pair on the card.
  (b) and (c) moved to the judge and to FIX-2962.
- **Analysis** — "before" moved from the agent's own checkout to a separate tree at the base,
  because a restore cut off by the done check's deadline would leave the review on the wrong
  commits.
- **Review, round 1** — the capture became an option on `commandCheck` instead of a sibling
  wrapper, so its order holds by construction and its own time bound is added to the check's; the base copy became `git archive`
  instead of a worktree, which registers nothing in git; D2's *Locks in* now names the org-board
  limit. Because the reviewer showed both the order and a worktree's leftovers were unowned.

## Notes from review

- "Consider naming the workforce twin explicitly in this spec (e.g. `projectScreenshots()` beside `projectChecks()` in `packages/workforce/src/projects/`), the same way checks are wired through `run-project.ts` / coder kit." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6024#discussion_r4759767510))
- "Booting and photographing sidebar, conversation, review card, *and* Open review is broader than the goal verification needs … consider documenting a minimum screen set for the lab command and treating extra surfaces as follow-up." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6024#discussion_r4759767532))
- "When checks already ran a full build on head, the screenshot command may repeat install/build on head *and* base. Consider whether the project script can reuse artifacts from the check phase where safe … worth a line in harness-manager README." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6024#discussion_r4759767540))

These are inputs, not instructions. Adopt, adapt, or discard.

**Open: none.**
