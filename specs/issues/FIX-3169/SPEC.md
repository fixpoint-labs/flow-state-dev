# FIX-3169 · Teammates on the `.flow-state/` layout

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **runs `teammates start` with no folder** | Refused unless the shell is in an app folder with a `teammates.json` | Opens `~/Teammates`, which `teammates init` made, or this folder if it holds `.flow-state/settings.json`; the banner names which |
| **runs `teammates init` in a folder that isn't a git repository** | n/a: the team works in a hidden workspace | `init` says the folder becomes a git repository, and makes it one; the team's work is files there ([D1](DECISIONS.md#d1)) |
| **wants Teammates on their own repository** | Makes an app folder elsewhere and sets `workdir` | Runs `teammates init` in it. Settings in `.flow-state/settings.json` → `teammates` (committed); store and runs in `.flow-state/data/teammates/` (ignored). No `workdir` |
| **clones a repository whose `.flow-state/` sets `setup` and `checks`** | n/a | Neither runs, and `doctor` says the folder is untrusted, until they confirm once with `teammates init` |
| **has a Teammates folder from before 1.0** | It works | Every command refuses `teammates.json`, `.teammates/` or a draft `kits/` by name and says what goes where. Nothing is read, moved or deleted |
| **types a model key into Teammates** | Saved to the app folder's `.env.local` | Saved to their own key file (FIX-3165 D7, ER-11), so it works in every folder and never sits in a repository |

The app kit (FIX-3165) shipped the folder, keys, trust and one CLI. Until Teammates moves onto
them, it keeps a second copy of each, and runs a cloned folder's commands without asking.

## The goal, and how we'll know it's met

**Teammates runs from the folder it works in through the app kit alone: its settings, keys and
data where the kit puts them, no command from a folder nobody trusted, and a pre-1.0 folder
refused by name.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Teammates runs from the folder it works in, configured by the `.flow-state/` folder inside it" (the issue); FIX-3165's leg b: Teammates keeps no init, doctor, supervise, open, settings or `.env` code ([epic](../../epics/FIX-3165/SPEC.md#the-goal-and-how-well-know-its-met)) |
| **Smaller, and rejected** | "`teammates.json` becomes `.flow-state/settings.json`." Keeps the copies, the `workdir` split, and runs a cloned folder's `checks` |
| **Bigger, and not this issue's** | What `serve` becomes ([pending the PM](DECISIONS.md#out-of-scope)); the clean-machine install (FIX-3162) |
| **Not done if** | The goal check never ran the real `teammates` command · the untrusted leg passes because the fixture sets no `checks` · `init` writes `.flow-state/` beside a `teammates.json` · `TEAMMATES_CHECKS` in a folder `.env` applies · Teammates keeps its own `settings`, `env-file`, `init`, `doctor`, `supervise` or admin code (`recover.ts` may stay while FIX-3191 is open) |

```mermaid
flowchart LR
  T["a temp repo · checks writes a marker · init --trust"] --> S["teammates start · real command"]
  S -->|"store under .flow-state/data/teammates · marker written"| P["PASS"]
  U["the same repo · never trusted"] --> S
  S -->|"task settles · no marker · doctor says untrusted"| P
  N["a plain folder · init --trust"] -->|"it is a git repository · a task runs in it"| P
  O["a folder with teammates.json"] -->|"init, start, doctor refuse it · nothing written"| P
  C["control · checks read from the raw folder file"] -.->|"must FAIL · marker written untrusted"| S
```

The check reads the disk after a real run: the marker, the store's path, what `init` wrote.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/runs-from-its-folder/` · scripted model and harness · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | Trusted: store under `.flow-state/data/teammates/`, the `checks` marker exists. Untrusted: the task settles, no marker, `doctor` prints *not trusted*. Plain folder: after `init` it holds `.git`, and a coding task settles in it. Old layout: `init`, `start`, `doctor` exit non-zero naming the file; no `.flow-state/` appears. `TEAMMATES_ALLOW_HTTP=1` in a key file: `serve --host 0.0.0.0` exits 2 |
| **Input** | A temp repository whose folder `settings.json` sets `checks` to a marker-writing command. `setup` in its place must pass too |
| **Anti-game** | Read the marker and paths on disk, never `kitSettings`' return. The scripted harness must reach harness-manager's checks step |
| **Control that must fail** | `GOAL_CONTROL=checks-from-raw-file` must FAIL on "no marker". Today's `main` fails the trusted leg |

## What changes

![Today: an app folder with teammates.json, .env.local and .teammates, a workdir setting that points at a separate checkout, and Teammates' own copies of init, doctor, settings, keys, supervise and admin (recover.ts until FIX-3191). After: the repository is the working root, its .flow-state holds settings under teammates, a .env and data/teammates; the person's own key scope holds defaults, keys and the trust record; Teammates calls the app kit and keeps only its kit, its start hook and serve](figures/what-changes.svg)

One folder in place of two, and the app kit's code in place of Teammates' copies.

```diff
- teammates init my-team --workdir ~/code/app     # my-team/teammates.json
- { "model": "openai/gpt-6-luna", "workdir": "~/code/app", "checks": ["pnpm test"] }
+ cd ~/code/app && teammates init                 # trust this folder?
+ # ~/code/app/.flow-state/settings.json
+ { "teammates": { "model": "openai/gpt-6-luna", "checks": ["pnpm test"] } }
```

```diff
- // cli/bin.ts over server/{init,doctor,settings,env-file,supervise}.ts
+ const teammates = defineKit({ name: "teammates", config: z.object({ checks: trustedOnly(z.array(z.string())).optional(), /* … */ }) });
+ createAppCli({ app: "teammates", kit: teammates, defaultFolder: "~/Teammates", defaultPort: 4400, gitRepository: true, start: (opened) => openTeammates(…) });
```

**Docs:** no reader-facing page in this PR. The changeset names the layout break; at release
`/release-docs` updates `catalog/starters/teammates.md`. In this PR,
`docs/contributing/teammates-from-a-checkout.md` drops `TEAMMATES_APP`, `TEAMMATES_WORKDIR` and
`.teammates/`.

## What stays as it is

- What Teammates does on screen; the starter team, the package's own `workforce/`.
- `serve`'s gateway, sign-in, hash and plain-HTTP refusal (FIX-3151 D8 and its amendment).
- `TEAMMATES_*` overrides over `kitSettings.read`, less the three this removes.
- Every `.fsdev` spelling (FIX-3177's).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `app-kit-settings`, `app-keys`, `app-folder-trust` | **Builds on.** `settings.ts`' schema becomes the kit's `config`; `env-file.ts` and #6322's snapshot go |
| `app-cli`, `app-host` · `createAppCli` | **Builds on.** Its old-layout check widens to an app's list (FIX-3177); `defaultPort` (FIX-3180) |
| Teammates' `init`, `doctor`, `supervise`, `main`, `start`, `open`, `admin*` | **Removes.** `recover.ts` stays until FIX-3191 |
| `open.ts`' `ownWorkspace` | **Replaced** by [D1](DECISIONS.md#d1) |
| `gateway.ts`, `sign-in.ts` | **Leaves alone** |
| Whatever else reads Teammates' folder | Searched `teammates.json`, `.teammates/`, `TEAMMATES_APP`, `TEAMMATES_WORKDIR` in `packages/`, `goals/`, `docs/`: Teammates, 11 goal files, two docs. Each updated (BP-034) |
| FIX-3151 [D7](../../epics/FIX-3151/DECISIONS.md#d7) | **Superseded in part**: `teammates-admin` goes to the app kit (accepted 2026-12-10); exit 75 kept |
| FIX-3151 [D8](../../epics/FIX-3151/DECISIONS.md#d8) and its amendment | **Kept.** The opt-ins come from `launchEnv` |
| FIX-3151 ER-5 | **Reworded** in this PR: the person's own key scope, per principal (FIX-3165 ER-11), is the one place outside the working folder (FIX-3176 D1 already writes there) |
| FIX-3176: `setup`, `checks`, `user`, `workdir`, `harness` are `trustedOnly` | **Kept**, less `workdir`, which this removes |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| The `teammates` kit's `config` | `kit` · FIX-3165 D5 | Composed: D5 names it; FIX-3179 may declare the kit first |
| `createAppCli({ defaultPort })` (FIX-3180 builds it) | `app-cli` · `--port`, default `0` | Extends: a free port each start loses the address people keep |
| `createAppCli({ gitRepository })`, default false: when true and no repository holds the working root, the kit's `init` runs `git init` and its confirmation says so (FIX-3173's command-mount PR, fallback FIX-3180) | `app-cli` · `init` | Extends: [D1](DECISIONS.md#d1) happens where the person confirms. Teammates passes `true` and adds no `init` code |

| The debt | |
|---|---|
| **Removes** | About 1,200 lines of Teammates copies; the `workdir` and `port` settings; `TEAMMATES_WORKDIR`, `TEAMMATES_APP`, `TEAMMATES_PORT` |
| **Adds** | Teammates' old-layout names (permanent before 1.0, BP-034; shared helper FIX-2352). A few lines of argv switch in `cli/bin.ts` routing `serve` and `hash-password`, until `createAppCli`'s command mount lands; FIX-3173 builds it and deletes the switch |
| **Leaves** | `serve`'s gateway (pending the PM); `recover.ts` until FIX-3191 |

**Net: down.**

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size.** If wrong: Teammates 1.0 ships a
second loader a cloned repository can steer.

**[The debt](#whats-already-here-and-the-debt), net down:** Teammates' copies go; two `createAppCli`
options (`defaultPort`, `gitRepository`) and a refusal list come. If wrong: Teammates keeps a copy
and leg b fails.

1. **[D1](DECISIONS.md#d1) · The folder you `init` becomes a git repository if it isn't one.** If
   wrong: someone's `teammates init ~/Documents` puts their documents under git.

**Open: none.** Epic amendment in this PR: FIX-3151 ER-5's wording.

Feature · `teammates` + `app` · large · epic [FIX-3151](../../epics/FIX-3151/SPEC.md)
