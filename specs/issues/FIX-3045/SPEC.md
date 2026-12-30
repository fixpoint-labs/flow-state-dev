# FIX-3045 · A run that changes UI shows before/after screenshots on its review

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **reviews a run that changed a screen, from the feed card** | Reads the PR link, the run's own summary, What changed and a checks count. Nothing shows what the screen looks like, so a wrong UI reads as done (#5999) | Sees the first changed screen as two thumbnails, before and after, under What changed, and "+N more" when more than one changed ([D3](DECISIONS.md#d3)) |
| **opens the review (Open review)** | The same text, longer | Every captured screen as a before/after pair, the changed ones first. A click shows one full size |
| **reviews a run that changed no UI files** | The receipt | The same receipt. No capture ran, so the run took no extra time |
| **reviews a run whose capture failed** | n/a | One muted line, "No screenshots: <why>". The run is not failed or sent back for it |
| **runs a project with no screenshot command** | n/a | Nothing changes. Screenshots are opt-in, like checks |
| **reviews a run in an app other than Teammates** | n/a | The review's data carries the screenshots. Only Teammates draws them in this issue |

The run's own summary restates the brief, so it reads as success even when the screen is wrong.
A picture taken by something other than the agent is the cheapest independent check a reviewer
can make in a second.

## The goal, and how we'll know it's met

**A reviewer can see, on the Teammates review card and in Open review, what a run did to each
screen it touched, before and after, taken by the project's own command and not chosen by the
agent, without opening the app.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake "couldn't tell from the Teammates review card that #5999 was wrong. He had to open the app and see the sidebar himself" ([FIX-3045](https://linear.app/fixpoint-labs/issue/FIX-3045)) |
| **Smaller, and rejected** | "The agent attaches screenshots to its report." The agent shows what it meant to build. #5999's agent would have shown its static list proudly. Also rejected: capture works in a fixture repo only. Jake reviews runs on flow-state-dev, so that repo gets a command for the Teammates lab here too |
| **Bigger, and not this issue's** | (b) a line on whether the work matches the intent: the goal judge already reads that, and Open review shows it. Putting its line on the feed card is a small follow-up after FIX-3030 makes the judge advisory, to file on merge. (c) a count of unresolved review comments: FIX-2962 already plans that count from FIX-2959's reply check; the card reads the same record when it lands. Pixel-diff grading and visual regression tests are not this issue's |
| **Not done if** | Before and after are the same picture (both taken at the head) · the "before" is taken by moving the agent's own checkout · the thumbnails show only in a fixture app, never on a flow-state-dev run in Teammates · a failed capture fails the run · the images land in the run's branch or PR · a run that touched no UI files pays for a capture |

```mermaid
flowchart LR
  I["a scripted run edits a fixture screen · real checkout and capture"] --> R["review card and Open review · in a real browser"]
  R -->|"two images served · they differ · after shows the edit"| P["PASS · goal met"]
  C["control · before taken at the head"] -.-> I
  R -.->|"under the control"| F["must FAIL · they differ"]
```

The check reads the images the browser loaded, not the review's data.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/a-review-shows-its-screenshots/`, new, on the lab's boot (`goals/teammates-lab/lab.mts`). Model: none. The scripted harness commits a fixed edit to a fixture repo, and the repo's own screenshot command renders its one page with Chromium. Run by the implementer at completion, verdict in the implementation PR. It needs a real browser; `fsd-qa` takes it only if the implementer can't run one |
| **Signal** | **pair:** the card draws two images that load from the blob route, decode, and differ. **edit:** a pixel inside the edited button is the "before" colour in one image and the "after" colour in the other. **all:** Open review draws every pair the command wrote. **quiet:** a second task whose edit touches no screenshot path shows no images and no capture in its run record. **evidence:** a third task whose command exits 1 completes review normally and shows the "No screenshots" line |
| **Input** | A fixture repo with one HTML page whose button the edit turns from red to green. A different page, or an edit to its text, must pass too |
| **Anti-game** | Don't assert on the review data's references or the component's props. Both pass while the images are the same picture or don't load |
| **Control that must fail** | `GOAL_CONTROL=before-at-head` (the before shot is taken without moving to the base) must FAIL **pair** and **edit**. Today's `main` must FAIL **pair** |
| **Second leg, the real need** | The Teammates lab's own command, run by the implementer at #5999's head and its base, shows the Delegates names twice only in "after". The PR shows both images. A person looks; no script grades it |

## What changes

![Today the review card shows text only; after, a capture step runs the project's own command at the base and at the head, keeps the images in the user's files, and the card and Open review draw them](figures/what-changes.svg)

The top line is today's review. The bottom line adds one step after the checks pass, which runs
only when a changed file matches a screenshot path.

**A project names its screenshot command, beside its checks:**

```diff
  // the project's settings, or the coder kit's options for a host without projects
  checks: ["pnpm typecheck", "pnpm --filter @flow-state-dev/teammates test"],
+ screenshots: [
+   { command: "pnpm --filter @flow-state-dev/teammates screenshots", paths: ["labs/teammates/src/**"] },
+ ],
```

**The command's whole contract:** prepare its own tree (install, build), then write one PNG per
screen into the folder in `FSD_SCREENSHOTS_DIR`, named the same at the base and at the head. It
runs once in the run's checkout and once in a clean copy of the base commit (`git archive`, under
the user's private temp root; nothing is registered in git).

**Docs:** update the harness-manager README (the `screenshots` option on `commandCheck`) and the
coder kit's options page with `screenshots`; extend the projects page's settings list. No new page.

```mermaid
flowchart LR
  R["run ends · checks pass"] --> M{"a changed file matches paths"}
  M -->|"no"| V["review as today"]
  M -->|"yes"| H["command at the head"]
  H --> B["command at the base · a clean copy of its commit"]
  B --> K["keep the images in the user's files"]
  K --> V2["review data carries the pairs"]
  V2 --> C["Teammates card and Open review"]
```

Capture is an option on `commandCheck`, so it runs only after the commands pass, by construction,
and its own `screenshots.timeoutMs` is added to the check's bound after the commands' budget. A host that names no screenshots gets the same run it gets today.

## What stays as it is

- The run report and its reader. Screenshots ride the review's data beside the checks, not the
  report text (FIX-3019 D1).
- The review card's foot: the single action from FIX-3032 (#6015).
- The run's verdict. No screenshot ever fails, retries or holds a run.
- Core and Engine know nothing of reviews, runs or screenshots.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `commandCheck` (`harness-manager`) and `projectChecks()` (`workforce`): project commands run in the run's checkout, results on the review's data | **Extends.** `screenshots` is an option on `commandCheck`, read through the same project-settings path. One wrapper means the capture follows green commands and adds its own time bound to the check's, after the commands' |
| `runCheckoutCommands` (`workspace` mechanism) | **Builds on.** Runs the command; nothing new runs commands |
| The user attachment seam (`attachment` mechanism): `keepAttachmentsForUser` copies existing files into the user's scope | **Extends.** One more call keeps bytes a block made, not a copy ([D2](DECISIONS.md#d2)) |
| `PreviewBoot` (`workspace`, `src/preview.ts`): a project declares how its app boots headless, for `fsdev worktrees preview --boot` | **Leaves alone, for now.** A shape where a project declares a boot and a list of paths, and the framework photographs them, is in [Considered and dropped](DECISIONS.md#considered-and-dropped). Its boot runner only proves a boot and is not exported. The Teammates script boots the lab through the goals' existing `startTeammates`, so the lab gets no new way to boot |
| Worktree creation (`provisionWorktree`, `workspace`) | **Not used.** The base is a `git archive` copy, not a worktree: nothing registers in the shared git directory, and a killed capture leaves only a temp folder |
| The blob read route, `GET …/blobs/:id`, images inline, user-kept files readable by their user | **Builds on.** The card loads images there |
| The registry `attachments` thumbnails | **Builds on.** The pair draws with them |
| The goal judge and its verdict at the top of Open review | **Leaves alone.** It is the intent check (b) asks for |
| Anything else that captures UI images | **None in a run.** Searched `screenshot`, `capture`, `chromium`, `playwright` across `packages/` and `labs/`: only test suites and goals take screenshots. Codex's `turn-images` writes images a user sent to disk; it captures nothing. Teammates has no Playwright harness today; the issue assumed one |
| FIX-3019 D1, the report read from the answer at read time | **Kept.** Screenshots are data on the stop, not report text |
| FIX-3029, the feed card as a compact receipt | **Amended** by [D3](DECISIONS.md#d3): one thumbnail pair joins the receipt |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| A `screenshots` option on `commandCheck`, `screenshots` on its verdict and the review's data | `commandCheck`; a sibling mode wrapper | Extends `commandCheck`. The verdict already carries evidence (`checks`). A sibling wrapper could compose in either order and would add a second time bound |
| A clean copy of the base commit for the "before" run | `provisionWorktree`; moving the run's checkout | New, small: `git archive` into the private temp root, removed with the capture. A worktree registers in the shared git directory; moving the checkout risks the review's commits |
| A way for a block to keep new bytes in the user's files | `attachment` · `keepAttachmentsForUser` | One new call on the same seam, beside `keep`: `keep` copies files that already have a reference and can't take bytes. Same owner, same read path, same limits. `keep` is not widened, so its callers keep their contract |
| `screenshots` on the project settings and the coder kit | `checks` on both | Mirrors it. Optional and empty by default (BP-030) |
| A `screenshots` command for the Teammates lab | `goals/teammates-lab/lab.mts`, the lab's boot | Composed: it starts the lab the way goals do and photographs named screens |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | A `commandCheck` option, the base-copy step, a `screenshots` field on the done verdict and on the review data, a registry pair component, a project and coder-kit setting, the public `FSD_SCREENSHOTS_DIR`, and a Playwright dependency for the Teammates lab. A second command list beside `checks` is permanent by design: the two lists mean different things. No lifecycle deletes files kept for the user when their task goes (a `discard` call exists, nothing calls it on task removal); brief files already work this way, and screenshots add more per review round. Issue to file on merge (filing was blocked here) |
| **Leaves** | Shift Manager and the claude-code-style lab carry the data but draw no screenshots. On a board kept per organization, the images are the run starter's files, so only the starter's browser loads them ([D2](DECISIONS.md#d2)); Teammates boards are per user. The judge's line on the feed card and the review-comment count, as above |

**Net: up.** An option, a base-copy step, a seam call, two data fields, a setting, a component and a lab script,
with a storage cleanup owed. Nothing is removed.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** before/after taken by the
system, on the card and in Open review, on Jake's own repository. (b) and (c) go elsewhere. If
wrong: we ship pictures in a fixture only, or hold this open for an intent check the judge
already does.

**[The debt](#whats-already-here-and-the-debt), net up:** an option, a base-copy step, a seam call, two
fields, a setting, a component and a lab script are added, nothing removed, and kept images pile up until a cleanup lands. If wrong: storage
grows without an owner.

1. **[D1](DECISIONS.md#d1) · The project's own command takes the screenshots, at the head in the
   run's checkout and at the base in a clean copy of its commit, after the checks pass.** If wrong: every
   project must write a command before it sees anything, and each capture pays a base build.
2. **[D2](DECISIONS.md#d2) · Images are kept in the user's own files, through one new generic
   core call.** If wrong: one more framework seam, and storage that only grows.
3. **[D3](DECISIONS.md#d3) · The card shows the first changed pair; Open review shows them all.**
   If wrong: the receipt grows a picture on every UI run.

**Open: none.** D1 is the one to weigh.

Improvement · `core` + `engine` + `harness-manager` + `workforce` + `ui` + Teammates lab · large · no epic
