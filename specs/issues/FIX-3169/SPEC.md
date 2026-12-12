# FIX-3169 · Teammates on the `.flow-state/` layout

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **runs `teammates start` with no folder** | Refused outside an app folder with a `teammates.json` | Opens `~/Teammates`, which `teammates init` made, or this folder if it holds `.flow-state/settings.json`; the banner names which |
| **runs `teammates init` in a folder that isn't a git repository** | n/a: the team works in a hidden workspace | `init` says the folder becomes a git repository, and makes it one; the team's work is files there ([D1](DECISIONS.md#d1)) |
| **wants Teammates on their own repository** | Makes an app folder elsewhere and sets `workdir` | Runs `teammates init` in it, or in a folder inside it (a monorepo package): the team works in that repository. Settings in `.flow-state/settings.json` → `teammates` (committed); store and runs in `.flow-state/data/teammates/` (ignored). No `workdir`. The repository that holds `$HOME` (dotfiles), by a top at or above `$HOME` or the same common git dir: `init` and `start` refuse it by name, with `git init <folder>` as the fix, before writing `.flow-state/` or `.gitignore` ([D1](DECISIONS.md#d1-home)) |
| **clones a repository whose `.flow-state/` sets `setup` and `checks`** | n/a | Neither runs, and `doctor` says the folder is untrusted, until they confirm once with `teammates init` |
| **has a Teammates folder from before 1.0** | It works | Every command refuses `teammates.json`, `.teammates/` or a draft `kits/` by name and says what goes where. Nothing is read, moved or deleted |
| **types a model key into Teammates** | Saved to the app folder's `.env.local` | Saved to their own key file (FIX-3165 D7, ER-11), so it works in every folder and never sits in a repository |

The app kit (FIX-3165) shipped the folder, keys, trust and one CLI. Until Teammates moves onto
them, it keeps copies, and runs a cloned folder's commands without asking.

## The goal, and how we'll know it's met

**Teammates runs from the folder it works in through the app kit alone: its settings, keys and
data where the kit puts them, no command from a folder nobody trusted, and a pre-1.0 folder
refused by name.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Teammates runs from the folder it works in, configured by the `.flow-state/` folder inside it" (the issue); FIX-3165's leg b: Teammates keeps no init, doctor, supervise, open, settings or `.env` code ([epic](../../epics/FIX-3165/SPEC.md#the-goal-and-how-well-know-its-met)) |
| **Smaller, and rejected** | "`teammates.json` becomes `.flow-state/settings.json`." Keeps the copies, the `workdir` split, and runs a cloned folder's `checks` |
| **Bigger, and not this issue's** | What `serve` becomes ([pending the PM](DECISIONS.md#out-of-scope)); the clean-machine install (FIX-3162) |
| **Not done if** | The goal check never ran the real `teammates` command · the untrusted leg passes because the fixture sets no `checks` · `init` writes `.flow-state/` beside a `teammates.json` · `TEAMMATES_CHECKS` in a folder `.env` applies · Teammates keeps its own `settings`, `env-file`, `init`, `doctor`, `supervise`, admin, last-failure or folder-fingerprint code (`recover.ts`' rollback stays until FIX-3191) · a key typed on Settings lands in the folder |

```mermaid
flowchart LR
  T["a temp repo · checks writes a marker · init --trust"] --> S["teammates start · real command"]
  S -->|"store under .flow-state/data/teammates · marker written"| P["PASS"]
  U["the same repo · never trusted"] --> S
  S -->|"task settles · no marker · doctor says untrusted"| P
  N["a plain folder · init --trust"] -->|"it is a git repository · a task runs in it"| P
  O["a folder with teammates.json"] -->|"init, start, doctor refuse it · nothing written"| P
  K["Settings · type a key"] -->|"in ~/.flow-state/.env · shown set, never its value"| P
  C["control · checks read from the raw folder file"] -.->|"must FAIL · marker written untrusted"| S
```

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/runs-from-its-folder/` · scripted model and harness · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | Trusted: store under `.flow-state/data/teammates/`, the `checks` marker exists. Untrusted: the task settles, no marker, `doctor` prints *not trusted*. Plain folder: after `init` it holds `.git`, and a coding task settles in it. Home repository: with `HOME` a repository, `init` and `start` on a folder under it, a `.git` file pointing at it, or a linked worktree of it are refused naming that repository, and the folder gains no file; a monorepo or a submodule below `HOME` is not refused. Old layout: `init`, `start`, `doctor` exit non-zero naming the file; no `.flow-state/` appears. Keys: one typed on Settings is in `~/.flow-state/.env` and shows as set, never its value. `TEAMMATES_ALLOW_HTTP=1` in a key file: `serve --host 0.0.0.0` exits 2 |
| **Input** | A temp repository whose folder `settings.json` sets `checks` to a marker-writing command. `setup` in its place must pass too |
| **Anti-game** | Read the marker and paths on disk, never `kitSettings`' return. The scripted harness must reach harness-manager's checks step |
| **Control that must fail** | `GOAL_CONTROL=checks-from-raw-file` must FAIL on "no marker". Today's `main` fails the trusted leg |

## What changes

![Today: an app folder with teammates.json, .env.local and .teammates, a workdir setting that points at a separate checkout, and Teammates' own copies of init, doctor, settings, keys, supervise, admin, keys adapter, failure-record reads and folder fingerprint; recover.ts' rollback stays until FIX-3191. After: the repository is the working root, its .flow-state holds settings under teammates, a .env and data/teammates; the person's own key scope holds defaults, keys and the trust record; Teammates calls the app kit, whose start is the one failure-record writer and whose keys route and view Settings uses, and keeps only its kit, its start hook, serve and the keys UI](figures/what-changes.svg)

One folder in place of two, and the app kit's code in place of Teammates' copies. Settings' keys
section moves onto the app kit's keys route and view, which #6358 adds with no UI.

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

**Docs:** the changeset names the layout break; `/release-docs` updates
`catalog/starters/teammates.md`. `docs/contributing/teammates-from-a-checkout.md` drops
`TEAMMATES_APP`, `TEAMMATES_WORKDIR` and `.teammates/`.

## What stays as it is

- What Teammates does on screen; the starter team, the package's own `workforce/`.
- `serve`'s gateway, sign-in, hash and plain-HTTP refusal (FIX-3151 D8 and its amendment).
- `TEAMMATES_*` overrides over `kitSettings.read`, less the three this removes.
- Every `.fsdev` spelling (FIX-3177's).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `app-kit-settings`, `app-keys`, `app-folder-trust` | **Builds on.** `settings.ts`' schema becomes the kit's `config`; `env-file.ts` and #6322's snapshot go |
| `app-cli`, `app-host` · `createAppCli` | **Builds on.** Its old-layout check takes an app's paths, `createAppCli({ oldLayout })` (FIX-3177, #6369). `defaultPort` (#6358) |
| Teammates' `init`, `doctor`, `supervise`, `main`, `start`, `open`, `admin*` | **Removes**, with `recover.ts`' `readLastFailure`, `clearLastFailure` and `folderFingerprint`, replaced by the app kit's (#6358). `recordGoodStart` and `recoverFromFailedStart` stay until FIX-3191, the latter only restoring settings: the kit's `recordFailure` is the one writer of `last-failure.json` |
| `open.ts`' `ownWorkspace` | **Replaced** by [D1](DECISIONS.md#d1) |
| `gateway.ts`, `sign-in.ts` | **Leaves alone** |
| Whatever else reads Teammates' folder | Teammates, 11 goal files and two docs name the old layout or its variables. Each updated (BP-034) |
| FIX-3151 [D7](../../epics/FIX-3151/DECISIONS.md#d7) | **Superseded in part**: `teammates-admin` goes to the app kit; exit 75 kept |
| FIX-3151 [D8](../../epics/FIX-3151/DECISIONS.md#d8) and its amendment | **Kept.** The opt-ins come from `launchEnv` |
| FIX-3151 ER-5 | **Reworded** here: the person's own key scope (FIX-3165 ER-11) is the one place outside the working folder |
| FIX-3176: `setup`, `checks`, `user`, `workdir`, `harness` are `trustedOnly` | **Kept**, less `workdir` |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| The `teammates` kit's `config` | `kit` · FIX-3165 D5 | Composed: D5 names it; FIX-3179 may declare the kit first |
| `createAppCli({ defaultPort })`, in #6358 | `app-cli` · `--port`, default `0` | Extends: a free port each start loses the address people keep |
| `createAppCli({ gitRepository })`, in #6359: when no repository holds the working root, `init` runs `git init` and its confirmation says so | `app-cli` · `init` | Extends: [D1](DECISIONS.md#d1) happens where the person confirms. Teammates passes `true` |
| Teammates' keys UI on the app kit's keys route and view (#6358) | FIX-3154's Settings screen (#6321) | Composed: its keys section re-points. **Added to scope** by amendment |

| The debt | |
|---|---|
| **Removes** | About 1,200 lines of Teammates copies; the `workdir` and `port` settings; `TEAMMATES_WORKDIR`, `TEAMMATES_APP`, `TEAMMATES_PORT` |
| **Adds** | Teammates' old-layout names (permanent before 1.0, BP-034; shared helper FIX-2352). A few lines of argv switch in `cli/bin.ts` routing `serve` and `hash-password`, only if #6359's command mount hasn't merged; FIX-3173 then deletes it |
| **Leaves** | `serve`'s gateway (pending the PM); `recover.ts`' rollback until FIX-3191, writing no failure record |

**Net: down.**

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size.** If wrong: Teammates 1.0 ships a
second loader a cloned repository can steer.

**[The debt](#whats-already-here-and-the-debt), net down:** Teammates' copies go; it uses
`defaultPort` (#6358) and `gitRepository` (#6359), both open, and adds a refusal list. If wrong:
Teammates keeps a copy and leg b fails.

1. **[D1](DECISIONS.md#d1) · The folder you `init` becomes a git repository if it isn't one.** If
   wrong: someone's `teammates init ~/Documents` puts their documents under git.

**Open in this spec: none.** Out of scope, pending the product owner: [what `serve` becomes](DECISIONS.md#out-of-scope).
No epic amendment: ER-5 was reworded on main in #6356.

Feature · `teammates` + `app` · large · epic [FIX-3151](../../epics/FIX-3151/SPEC.md)
