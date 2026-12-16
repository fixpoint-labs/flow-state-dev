# Code Reviewer (`code-reviewer`)

Example Teammates plugin that automatically reviews coding tasks with a **different coding harness** than the one that wrote the code (falling back to a normal non-harness model when no alternate harness is available), **before** you merge or mark the task done.

## How it works

1. **Pre-merge trigger (`harnesses.slots.hooks.reviewRequested`)**: As soon as a coding task finishes coding with commits and opens the Review dialog (and again on every revision round after *Request changes*), the hook checks the diff for changed code files (skipping docs-only diffs) and dispatches internal review intake to **Review Manager** (a `workforce.slots.hooks.taskSettled` fallback also catches non-reviewed coding tasks).
2. **Review Manager (`review-manager`)**: Never performs reviews in its main UI conversation. Its internal `intakeReview` action creates a dedicated per-review resource in the user-scoped `codeReviews/*` collection and files a review task to **Code Reviewer**, with a short title the model names (the clipped task title when it can't) and a brief carrying the coding task's full ask, its branch, folder and changed files.
3. **Code Reviewer (`code-reviewer`)**: Breaks the review into focused aspect sub-tasks assigned to **itself** (`session: "new"`), such as **Security**, **Code Quality**, **Anti-Bloat**, and **Over Engineering**. Each aspect sub-task runs a ready harness different from `codedHarness` directly and **read-only inside the coding task's own checkout**, where the change is (the flow is contributed through `harnesses.slots.workerFlows`, which hands it the app's harnesses). It is not a coding task, so it gets no checkout, setup, checks, commits or review gate of its own. If no alternate harness can run, or the coding task's folder is gone, it falls back to the configured `reviewModel` with the diff inline.
4. **Packaging & task feedback**: Once all aspect sub-tasks finish, Code Reviewer synthesizes them via `finalizeAndDeliverReview`, saves the verdict, summary, and findings onto the review's `codeReviews/*` resource, and attaches it to the coding task (surfacing live in the task's Review dialog before you merge, with one-click buttons to drop findings into *Request changes*, and messaging the task directly if it has already settled).
5. **Worker sidebar UI (left nav untouched)**:
   - Adds a **Reviews** tab inside **Review Manager's** right-hand worker panel (`teammates.slots.panelTabs`, scoped to `worker: "review-manager"`) showing every review left over time (search, verdict filters, expandable aspect sub-tasks & findings, Copy MD, Delete).
   - Adds an **Automated Code Review** card inside the coding task's Review dialog (`teammates.slots.taskReview`).

## Configuration (`plugin.json` / `.flow-state/settings.json`)

| Key | Default | Description |
|---|---|---|
| `autoReview` | `true` | Automatically trigger reviews when coding tasks with code changes enter review. |
| `preferredHarnesses` | `["claude-code", "codex", "cursor"]` | Preference order when choosing an alternate reviewer harness different from the coding harness. |
| `defaultAspects` | `["Security", "Code Quality", "Anti-Bloat", "Over Engineering"]` | Review aspects Code Reviewer breaks each review into. |
| `reviewModel` | `"intent/chat"` | Non-harness model used for Review Manager/Code Reviewer and as the fallback reviewer when no alternate harness is ready. |
| `codeFileExtensions` | Common code extensions (`.ts`, `.tsx`, `.js`, `.py`, `.go`, `.rs`, …) | File extensions that count as code changes. |

## Packing

```bash
pnpm --filter @flow-state-dev/teammates exec tsx cli/bin.ts pack ../../examples/plugins/code-reviewer --out ../../examples/plugins/code-reviewer
```
