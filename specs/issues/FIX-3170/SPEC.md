# FIX-3170 · This repository's own `.flow-state/` install

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **clones this repository and wants Teammates on it** | No `.flow-state/` at the root, so `teammates start` there opens `~/Teammates`, and `teammates start <checkout>` refuses it | With no step first, `pnpm teammates start` from anywhere in the checkout, or `teammates start <checkout>`, opens this repository. `pnpm teammates init` once turns on the committed `setup` and `checks`, and changes no file |
| **runs `pnpm --filter @flow-state-dev/teammates dev`** | It opens `packages/teammates/` as its folder: settings and store there, apart from `start`'s | It opens the repository root, the same settings and store `start` uses ([D2](DECISIONS.md#d2)) |
| **is a coding run Teammates starts on this repository** | Starts with no install and no checks, unless the person set `TEAMMATES_SETUP` and `TEAMMATES_CHECKS` | Runs the committed `setup` (`pnpm install`) first and must pass the committed `checks`, once the folder is trusted |
| **pulls a change to those committed commands** | n/a | `doctor` says the folder's settings changed; `setup` and `checks` stay unused until `pnpm teammates init` confirms them again |
| **wants their own coding agent or model** | Sets a variable | Sets it in `~/.flow-state/settings.json`: the repository commits none of them, so the person's own file holds |
| **wants a team of workers made for this repository** | Edits the package's own `workforce/` | The same, for now: a folder's own workers wait on [FIX-3207](https://linear.app/fixpoint-labs/issue/FIX-3207) ([D1](DECISIONS.md#d1)) |

Teammates moved onto `.flow-state/` (FIX-3169), but the repository that builds it still runs it
the old way: from the package's folder, or from a folder somewhere else.

## The goal, and how we'll know it's met

**This repository runs Teammates on itself from a committed `.flow-state/`, as any repository
would, and every way of starting it by hand in a checkout opens that one folder.**

| Is it the right goal? | |
|---|---|
| **The real need** | "This repository runs Teammates on itself from a checked-in `.flow-state/`, the way any other repository would" (the issue); FIX-3162's last leg: "`teammates start` at its root runs Teammates on it from its own `.flow-state/`" |
| **Smaller, and rejected** | "Commit a `settings.json`." Leaves `dev` on a second folder and `pnpm --filter … teammates start` opening `~/Teammates` |
| **Bigger, and not this issue's** | Workers of this repository's own in `.flow-state/` ([FIX-3207](https://linear.app/fixpoint-labs/issue/FIX-3207), after FIX-3172); the super app's folder (FIX-3199) |
| **Not done if** | `init` at the root leaves the tree dirty · `start` at the root names any folder but the root · `dev` keeps a store under `packages/teammates/` · a fresh clone needs a step before `teammates start <checkout>` opens it · a goal opens the developer's own checkout as its folder · the sweep finds an unclassified old name |

```mermaid
flowchart LR
  C["a fresh clone of this repository · a scratch HOME"] --> I["teammates init --trust at its root"]
  I -->|"exit 0 · git status empty"| S["teammates start · no folder named"]
  S -->|"banner names the root · store under its .flow-state/data/teammates · committed setup and checks in use"| P["PASS"]
  D["dev script"] -->|"banner names the root"| P
  W["old-ways sweep"] -->|"no unclassified name"| P
  X["control · settings.json removed"] -.->|"must FAIL · start opens HOME/Teammates"| S
```

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/this-repository/` · scripted model and harness · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | `a` before any `init`, `teammates start <clone>` opens it: `Folder: <clone>  (named)`, store under it. Then `init --trust` at the clone's root exits 0 and `git status --porcelain` is empty. The root holds no old-layout path (FIX-3199's R3). `b` `start` there, no folder named: `Folder:` names the root with *this folder has .flow-state/settings.json*; the store is `<root>/.flow-state/data/teammates/teammates.sqlite`; the app context lists the committed `setup` and `checks`. `c` the `dev` script's `Folder:` line names the repository root. `d` each goal on [FIX-3158](https://linear.app/fixpoint-labs/issue/FIX-3158)'s list that runs on a scripted model passes; the rest are listed with their run or why not. `e` [`poc/old-ways/sweep.sh`](poc/old-ways/sweep.sh) exits 0 with no `fix-3170` row left |
| **Input** | A clone of this repository at the commit under test, so the developer's own checkout and store are never touched |
| **Anti-game** | Read the banner, the files on disk and `git status`, never a resolver's return |
| **Control that must fail** | `GOAL_CONTROL=no-folder` deletes the clone's `.flow-state/settings.json`: `b` must FAIL, `start` opening `$HOME/Teammates`. Today's `main` fails `a` and `b` |

## What changes

![Today: this repository has no .flow-state at its root; the dev script opens packages/teammates as its folder, the package's teammates script opens ~/Teammates, and one goal names removed variables. After: the root holds a committed .flow-state with settings.json (the team's name, setup and checks) and a .gitignore of .env; pnpm teammates and the dev script both open the root, whose data is ignored under .flow-state/data/teammates; goals keep scratch folders](figures/what-changes.svg)

One folder, the repository's, for every way a person starts Teammates here; goals stay on their
own scratch folders.

```diff
  # the repository root
+ .flow-state/settings.json   { "teammates": { "name": "flow-state-dev", "setup": "pnpm install --frozen-lockfile --prefer-offline", "checks": ["pnpm typecheck"] } }
+ .flow-state/.gitignore      .env
  # package.json (root)
+ "teammates": "node packages/teammates/bin/teammates.mjs"
  # packages/teammates/package.json
- "teammates": "tsx cli/bin.ts"
  "dev": … fsdev dev, now with the repository root as its folder
```

**Docs:** no user docs; `/release-docs` already owns the starter pages that name `labs/teammates`.
`docs/contributing/teammates-from-a-checkout.md` → *Run it* is updated: the root folder,
`pnpm teammates init` once, and what `dev` opens. No changeset: nothing published changes.

## What stays as it is

- The `teammates` command, the app kit, and every `TEAMMATES_*` override still read.
- The goals' scratch folders (`goals/teammates-lab/lab.mts`).
- The super app's wiring (FIX-3199, which depends on this folder) and `serve` (FIX-3188).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `createAppCli`'s `init`, `start`, `doctor` (FIX-3181, FIX-3173) | **Builds on.** The committed files are what `init` writes; `start` picks the root because it holds `settings.json` (`resolveFolder`) |
| `kitSettings`, `trustedOnly`, trust (FIX-3176) | **Builds on.** `setup` and `checks` apply once trusted |
| Root `fsdev` script | **Builds on**: the same shape for `teammates` |
| `fsdev.config.mts` opening its working directory | **Kept**: goals rely on it; the `dev` script moves, not the config |
| The package's `teammates` script | **Removed**: it ran from `packages/teammates` and opened `~/Teammates` |
| [FIX-3169 D1](../FIX-3169/DECISIONS.md#d1) and [its amendment](../FIX-3169/DECISIONS.md#d1-home) | **Kept.** The root is its own repository below `$HOME` |
| [FIX-3165](../../epics/FIX-3165/DECISIONS.md) ER-2 | **Kept**: `.env` in the folder's `.gitignore`, `data/` by its own |
| FIX-3199 (super app, spec #6397) | **Depends on this**: it opens a checkout or a fresh clone, named, with no step first. This spec owns the committed files' contents; its D1 points here |
| FIX-3158 (folded in) | **Done by FIX-3169** but for one goal, `a-plugin-tab-in-teammates` (the sweep) |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| Root `teammates` script | `pnpm --filter … teammates` | Composed: same bin; the filter ran from the package's folder |

| The debt | |
|---|---|
| **Removes** | The package's `teammates` script; `dev`'s second folder; the goal's removed variable names |
| **Adds** | A committed `.flow-state/`, permanent by design; one root script |
| **Leaves** | A folder's own workers ([FIX-3207](https://linear.app/fixpoint-labs/issue/FIX-3207)); the super app (FIX-3199) |

**Net: flat.**

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size.** If wrong: Teammates 1.0
ships while its own repository runs it a way no user can.

**[The debt](#whats-already-here-and-the-debt), net flat:** one root script and a committed
folder in, one script and `dev`'s second folder out. If wrong: two folders a developer has to
tell apart.

1. **[D1](DECISIONS.md#d1) · "The team" here is this repository's settings for the starter
   team; its own workers wait on FIX-3207.** If wrong: the closure's repository leg passes
   without the team being this repository's.
2. **[D2](DECISIONS.md#d2) · Every way to start it by hand in a checkout opens the root.** If
   wrong: a developer loses the conversations `dev` kept in `packages/teammates/`.

**Open in this spec: two, for the EM** (engineering, two-way doors; [DECISIONS → Open](DECISIONS.md#open)): what a root `.flow-state/` changes for fsdev and the other labs, and what a Settings save during `pnpm dev` does to the tracked file.

Feature · `teammates` + repository config · small · epic [FIX-3151](../../epics/FIX-3151/SPEC.md)
