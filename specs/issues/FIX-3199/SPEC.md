# FIX-3199 · The super app opens Teammates on a `.flow-state/` folder

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **runs `pnpm dev` in the super app** | Teammates opens `packages/teammates` through `fsdev dev`, the one route that skips the `teammates` command. A `.teammates/` left there from before 1.0 stops it | Teammates opens this checkout, named, through `teammates start`. The checkout's own `.flow-state/`, which [FIX-3170](../FIX-3170/) commits, makes it a Teammates folder ([D1](DECISIONS.md#d1)) |
| **deploys the super app on Railway with a volume** | Sets `TEAMMATES_WORKDIR` for the checkout and `TEAMMATES_APP` for the data. Teammates ignores both since #6378 | Sets one variable, `SUPER_APP_TEAMMATES_FOLDER`. The super app clones this repository there when it is empty, and Teammates' data lives in it, under `.flow-state/data/teammates/` |
| **still has `TEAMMATES_WORKDIR` or `TEAMMATES_APP` set** | Silently ignored | Our Railway service, the one deployment that set them, is renamed in the deploy that merges the implementation. Anyone else: Teammates is not started, one log line names the variable and `SUPER_APP_TEAMMATES_FOLDER`, the other apps start ([D2](DECISIONS.md#d2)) |
| **has a volume checkout cloned before this change** | n/a | `teammates start` refuses it by name: it holds no `.flow-state/settings.json`. Pull, or delete the folder for a fresh clone |
| **opens `/teammates/` and signs in** | Works | Works, unchanged: the super app's sign-in and proxy stay as they are |

## The goal, and how we'll know it's met

**The super app starts Teammates the way every other route does: the `teammates` command, on a
folder the super app names, which holds `.flow-state/settings.json`; nothing in the super app
reads or sets Teammates' retired variables.**

| Is it the right goal? | |
|---|---|
| **The real need** | "The super app starts Teammates on a named folder that has `.flow-state/settings.json` in it, through the `teammates` command" (the issue); FIX-3151 ER-1: every route in runs the `teammates` command |
| **Smaller, and rejected** | "Delete the two variables." The super app keeps `fsdev dev --app`, which opens whatever folder it runs in, a second wiring ER-1 rules out |
| **Not done if** | The goal check reads the super app's arguments instead of Teammates' own banner and data path · the folder is chosen by `teammates start`'s "this folder" or default rule, not named · an old variable is set and Teammates starts anyway · the preview boot still sets `TEAMMATES_APP` · the route opens only without sign-in |

```mermaid
flowchart LR
  F["a temp clone of this repository · FIX-3170 .flow-state committed"] --> S["super app serve · SUPER_APP_ONLY=teammates · SUPER_APP_TEAMMATES_FOLDER set"]
  S -->|"sign in · GET /teammates/ is the page · banner names the folder as named · store under its .flow-state/data/teammates"| P["PASS"]
  C["control · folder argument dropped"] -.->|"must FAIL · banner says default or this folder"| S
```

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/the-super-app-opens-it-on-a-folder/` · real `run.mjs serve`, scripted model · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | Signed in, `GET /teammates/` answers 200 with Teammates' page; Teammates' stdout banner reads `Folder: <the folder>  (named)`; its store exists under `<folder>/.flow-state/data/teammates/`. Without sign-in the route answers the sign-in redirect. The one-line refusal is shown once, by hand, in the implementation PR; no lasting test pins the old names ([D2](DECISIONS.md#d2)) |
| **Input** | A shallow clone of this repository's branch on a temp path, so the `.flow-state/` is the one FIX-3170 commits, opened untrusted |
| **Anti-game** | Read the banner and the store path on disk, never `apps.mjs`' arguments |
| **Control that must fail** | `GOAL_CONTROL=no-folder-arg` starts `teammates start` with no folder: the banner is not `(named)`, so the check FAILS. Today's `main` fails the banner leg too |

## What changes

![Today: the super app runs fsdev dev --app on packages/teammates, sets TEAMMATES_APP for the preview boot, and clones into TEAMMATES_WORKDIR, which Teammates no longer reads. After: the super app runs teammates start on one named folder, SUPER_APP_TEAMMATES_FOLDER or this checkout, whose .flow-state/, committed by FIX-3170, makes it a Teammates folder; the clone fills that folder when it is empty; the two old variables are refused by name](figures/what-changes.svg)

One folder, named, in place of a working directory and two variables Teammates stopped reading.

```diff
  // apps/super-app/apps.mjs, the teammates entry
- { cmd: TSX, args: [FSDEV, "dev", "--app", "@flow-state-dev/teammates/app", "--port", "3130", "--no-open"], cwd: "packages/teammates" }
+ { cmd: TSX, args: [TEAMMATES_BIN, "start", folder, "--port", "3130", "--host", "127.0.0.1", "--no-open"] }
- preview: { …, env: { TEAMMATES_APP: "{scratch}" } }
+ preview: { command: [/* git init {scratch}, teammates init {scratch}, then */ TSX, TEAMMATES_BIN, "start", "{scratch}", "--port", "{port}", "--no-open"], … }
```

```diff
  # Railway variables
- TEAMMATES_WORKDIR=/fsdev/flow-state-dev
- TEAMMATES_APP=/fsdev/teammates
+ SUPER_APP_TEAMMATES_FOLDER=/fsdev/flow-state-dev
```

The repository root's `.flow-state/` is not this issue's: [FIX-3170](../FIX-3170/) owns its
contents and how it is made. This issue needs three things of it, stated in
[DECISIONS → D1](DECISIONS.md#d1): committed at the root (R1), opens untrusted (R2), no
old-layout path at the root (R3).

**Docs:** one user-docs line, for `/release-docs` (not edited in this PR or the implementation PR):
`apps/docs/docs/catalog/starters/teammates.md:67` still names `TEAMMATES_WORKDIR`, false since
#6378; drop it. Contributor docs: `apps/super-app/README.md` (Railway table with the rename, the volume notes, Settings)
and `docs/contributing/teammates-from-a-checkout.md` where it names the super app, in the
implementation PR. No changeset: `apps/super-app` is private.

## What stays as it is

- The super app's sign-in, proxy, landing page, button, restart, and port 3130.
- The clone itself: shallow, `SUPER_APP_TEAMMATES_REPO` and `_BRANCH`, the allowlisted git
  environment, never touching an existing checkout.
- `packages/teammates` and the app kit: nothing changes in either.
- Shift Manager, Claude Code Style and Kitchen Sink entries.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `teammates start <folder>` (`packages/teammates/cli/bin.ts`, `createAppCli`) | **Builds on.** It opens a named folder, refuses one without `.flow-state/settings.json` or on the old layout, and runs the one restart parent (FIX-3165 ER-5). The super app adds no check of its own and never spells `.flow-state` (ER-1) |
| `packages/teammates/fsdev.config.mts`: `fsdev dev --app` over `openTeammatesFolder(cwd)` | **Left** for `pnpm --filter @flow-state-dev/teammates dev`; the super app stops using it |
| `apps/super-app/workdir.mjs`: `ensureTeammatesWorkdir` | **Kept, renamed** to the folder: it reads `SUPER_APP_TEAMMATES_FOLDER`. Its clone rules stay |
| `recordingServer` (`apps.mjs`) and `superviseHost` (`packages/app/src/host/server/restart-parent.ts`) | **Composed** with the supervised host: under `pnpm dev`, restart detection must track the supervised server process. The preload deletes its variable in the restart parent first, so `execArgv` alone is not enough; how is the implementer's, verified in `pnpm dev` |
| FIX-3169 [D1](../FIX-3169/DECISIONS.md#d1) and its `$HOME` amendment | **Kept.** This checkout is a repository; the team works in it |
| FIX-3151 ER-1, ER-5; FIX-3165 ER-1, ER-2, ER-4, ER-5 | **Kept**; ER-1 (FIX-3151) is what this issue makes true for the super app |
| Ways to choose Teammates' folder: a named argument, "this folder", the default (`resolveFolder`, `packages/app/src/host/cli/folder.ts`) | **Builds on** the first. Searched `resolveFolder`, `workingRoot`, `TEAMMATES_`: no other way exists, and this adds none |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| `SUPER_APP_TEAMMATES_FOLDER` | `TEAMMATES_WORKDIR`, `TEAMMATES_APP` | Replaces both with one: since FIX-3169 the checkout and the data are one folder |
| The super app's default folder: this checkout, named | FIX-3170's committed `.flow-state/` | Composed: opens the folder FIX-3170 sets up; adds no file ([D1](DECISIONS.md#d1)) |
| The super app's refusal of the two old names | BP-034; the Teammates 1.0 no-shims rule | One line in `run.mjs`, beside the existing "Teammates will fail to start" line; no helper, no test pinning the names ([D2](DECISIONS.md#d2)) |

| The debt | |
|---|---|
| **Removes** | The super app's last `fsdev dev --app` route into Teammates; `TEAMMATES_WORKDIR` and `TEAMMATES_APP` as settings; the preview's `TEAMMATES_APP` |
| **Adds** | One line refusing two retired names (BP-034), no helper and no test |
| **Leaves** | A key typed on Teammates' Settings on Railway lives in the container's `~/.flow-state/` and is lost on redeploy; Railway variables are the keys there, as today. #6132 (open) also edits `run.mjs` and the README: the second to merge rebases |

**Net: down.**

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size.** If wrong: the super app keeps a
second wiring into Teammates, and ER-1 is false for it.

**[The debt](#whats-already-here-and-the-debt), net down:** a route and two variables go; one
variable comes. If wrong: a deployment opens the wrong folder
without saying so.

1. **[D1](DECISIONS.md#d1) · The super app opens Teammates on this repository, on the
   `.flow-state/` FIX-3170 sets up.** If wrong: a setting saved on Teammates' Settings in `pnpm dev`
   dirties a tracked file.
2. **[D2](DECISIONS.md#d2) · Railway is renamed on deploy day, and one line in `run.mjs` refuses
   the two old names for anyone else.** If wrong: the done-when's "no longer appear" is read as
   written, and a deployment we don't know of opens the wrong folder with no message.

**Open in this spec: none.** No app-kit change, so no cross-epic dependency on FIX-3165.

**Blocked by [FIX-3170](https://linear.app/fixpoint-labs/issue/FIX-3170)** (in spec): its committed
`.flow-state/` must meet R1–R3 before the implementation PR can pass its goal check.

Feature · `super-app` · small · epic [FIX-3151](../../epics/FIX-3151/SPEC.md)
