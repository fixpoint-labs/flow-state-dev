# FIX-3169 · Teammates on the `.flow-state/` layout

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **runs `teammates start` with no folder** | Refused unless the shell is in an app folder with a `teammates.json` | Opens `~/Teammates`, which `teammates init` made, or this folder if it holds `.flow-state/settings.json`. The banner names which. `~/Teammates` is the team's own git repository, so its work is files you can open ([D1](DECISIONS.md#d1)) |
| **wants Teammates to work on their own repository** | Makes an app folder elsewhere and points its `workdir` at the repository | Runs `teammates init` in the repository. Its settings sit in `.flow-state/settings.json` → `teammates` (committed); the store and coding runs in `.flow-state/data/teammates/` (ignored). There is no `workdir` |
| **clones a repository whose `.flow-state/` sets `setup` and `checks`** | n/a | Teammates opens it and runs neither command, and `doctor` says the folder is not trusted, until they confirm once with `teammates init` (or `init --trust`) |
| **has a Teammates folder from before 1.0** | It works | Every command refuses it by name (`teammates.json`, `.teammates/`, or a draft `kits/`) and says what to move where. Nothing is read, moved or deleted |
| **types a model key into Teammates** | Saved to the app folder's `.env.local` | Depends on the [open key question](DECISIONS.md#open-keys). Recommended: saved to their own `~/.flow-state/.env`, so it works in every folder and never sits in a repository |
| **runs Teammates on a server (Docker or `install.sh`)** | App folder `/data/app` with `teammates.json`; keys in its `.env.local` | The same volume and the same `serve`. `/data/app` holds `.flow-state/` and is trusted when it is first made. The trust record and the operator's keys also sit in the volume, so a new container keeps them. The plain-HTTP opt-ins still come only from the start-up environment |

The app kit (FIX-3165) shipped the folder, the keys loader, trust and one CLI. Until Teammates
moves onto them, Teammates keeps a second copy of each, and no command it runs waits for trust.

## The goal, and how we'll know it's met

**Teammates runs from the folder it works in through the app kit alone: its settings, keys and
data where the kit puts them, no command from a folder nobody trusted, and a pre-1.0 folder
refused by name.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Teammates runs from the folder it works in, configured by the `.flow-state/` folder inside it, instead of its own app folder" (the Linear issue); FIX-3165's leg b: "Teammates keeps no init, doctor, supervise, open, settings or `.env` code" ([epic](../../epics/FIX-3165/SPEC.md#the-goal-and-how-well-know-its-met)) |
| **Smaller, and rejected** | "`teammates.json` becomes `.flow-state/settings.json`." Hittable while Teammates keeps its own loader, its `workdir` split and runs a cloned folder's `checks` |
| **Bigger, and not this issue's** | What `serve` becomes, pending the product owner ([out of scope](DECISIONS.md#out-of-scope)); the clean-machine install (FIX-3162); plugin pages in Settings (FIX-3180, FIX-3154) |
| **Not done if** | The suite is green and the goal check never ran the real `teammates` command · the untrusted leg passes only because the fixture sets no `checks` · `init` writes `.flow-state/` beside a `teammates.json` · a `TEAMMATES_CHECKS` in a folder `.env` applies · Teammates still has its own `settings`, `env-file`, `init`, `doctor`, `supervise` or `recover` |

```mermaid
flowchart LR
  T["a temp repo · checks writes a marker · init --trust"] --> S["teammates start · real command · scripted harness"]
  S -->|"store under .flow-state/data/teammates · marker written"| P["PASS"]
  U["the same repo · never trusted"] --> S2["teammates start"]
  S2 -->|"task settles · no marker · doctor says untrusted"| P
  O["a folder with teammates.json"] -->|"init, start, doctor refuse it by name · nothing written"| P
  C["control · checks read from the raw folder file"] -.->|"must FAIL · marker written untrusted"| S2
```

The check reads the disk after a real run: the marker, the store's path and what `init` wrote.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/runs-from-its-folder/` · scripted model and harness · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | Trusted: the store is under `.flow-state/data/teammates/` and a coding task's `checks` marker exists. Untrusted: the task settles, the marker does not exist, `doctor` prints *not trusted*. Old layout: `init`, `start` and `doctor` exit non-zero naming the file, and no `.flow-state/` appears. `TEAMMATES_ALLOW_HTTP=1` in `.flow-state/.env` or `~/.flow-state/.env`: `serve --host 0.0.0.0` exits 2 |
| **Input** | A temp git repository whose folder `settings.json` sets `checks` to a command that writes a marker. A different command, or `setup` in place of `checks`, must pass too |
| **Anti-game** | Read the marker and the paths on disk, never `kitSettings`' return. The scripted harness must reach harness-manager's checks step, not skip it |
| **Control that must fail** | `GOAL_CONTROL=checks-from-raw-file` (Teammates reads `checks` from the folder file, not `kitSettings.read`) must FAIL on "the marker does not exist". Today's `main` fails the trusted leg |

## What changes

![Today: an app folder with teammates.json, .env.local and .teammates, a workdir setting that points at a separate checkout, and Teammates' own copies of init, doctor, settings, keys, supervise, recover and admin. After: the repository is the working root, its .flow-state holds settings under teammates, a .env and data/teammates; the person's ~/.flow-state holds defaults, keys and the trust record; Teammates calls the app kit and keeps only its kit, its start hook and serve](figures/what-changes.svg)

One folder in place of two, and the app kit's code in place of Teammates' copies.

**What a person types:**

```diff
- teammates init my-team --workdir ~/code/app
- teammates start my-team
+ cd ~/code/app && teammates init        # asks once to trust this folder
+ teammates start
```

**The settings file:**

```diff
- my-team/teammates.json
- { "model": "openai/gpt-6-luna", "workdir": "~/code/app", "checks": ["pnpm test"], "port": 4400 }
+ ~/code/app/.flow-state/settings.json
+ { "teammates": { "model": "openai/gpt-6-luna", "checks": ["pnpm test"] } }
```

**Teammates' command line:**

```diff
- // cli/bin.ts: init, start, doctor, plus server/{init,doctor,settings,env-file,supervise,recover}.ts
+ const teammates = defineKit({ name: "teammates", config: z.object({
+   model: z.string().optional(), checks: trustedOnly(z.array(z.string())).optional(), /* … */ }) });
+ createAppCli({ app: "teammates", kit: teammates, defaultFolder: "~/Teammates", defaultPort: 4400,
+   start: (opened) => openTeammates({ settings: opened.settings, dataRoot: opened.dataRoot, … }) });
```

**Docs:** no reader-facing page changes in this PR. The changeset names the layout break and
the refusal; at release `/release-docs` updates `catalog/starters/teammates.md` (its
`TEAMMATES_WORKDIR` line), and FIX-3176's guide already tells the `.flow-state/` story. In this
PR: `docs/contributing/teammates-from-a-checkout.md` drops `TEAMMATES_APP`, `TEAMMATES_WORKDIR`
and the `.teammates/` paths.

## What stays as it is

- What Teammates does on screen: conversations, tasks, review, routines.
- `serve`'s gateway, sign-in, password hash and plain-HTTP refusal (FIX-3151 D8 and its
  amendment). Only where it reads the folder and the opt-ins moves.
- The starter team: the package's own `workforce/` folder, not a plugin.
- `TEAMMATES_*` overrides, applied over `kitSettings.read` (FIX-3176), less the three this removes.
- Every `.fsdev` spelling: FIX-3177's.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `app-kit-settings` · `kitSettings` | **Builds on.** `server/settings.ts`' schema becomes the `teammates` kit's `config` |
| `app-keys` · `readKeys`, `writeKey`, `launchEnv` | **Builds on.** `server/env-file.ts` and #6322's `startedWith` snapshot go |
| `app-cli`, `app-host` · `createAppCli`, the one restart parent | **Builds on, and extends** with `defaultPort` and the app's old-layout names |
| `openAppFolder`'s `.fsdev` refusal | **Extends** to one list the app adds to, checked by `init`, `start` and `doctor` |
| `app-folder-trust` · `resolveTrust`, `grantTrust` | **Builds on.** A server install trusts its folder when it is made |
| Teammates `server/init.ts`, `doctor.ts`, `supervise.ts`, `main.ts`, `start.ts`, `open.ts` | **Removes** (FIX-3181 extracted them). `doctor`'s git and GitHub lines become `readiness` rows |
| `teammates-admin`, `admin-ops.ts`, the keys adapter, `recover.ts` | **Removes**, once FIX-3180's admin flow is on `main` meeting conditions (a)–(d) |
| `open.ts`' `ownWorkspace` | **Replaced** by [D1](DECISIONS.md#d1): the working root itself |
| `server/gateway.ts`, `sign-in.ts` | **Leaves alone** ([out of scope](DECISIONS.md#out-of-scope)) |
| Whatever else reads Teammates' folder | Searched `teammates.json`, `.teammates/`, `TEAMMATES_APP`, `TEAMMATES_WORKDIR` across `packages/`, `goals/`, `docs/`: Teammates itself, 11 goal files, the contributor guide and the published starter page. Each caller is updated (BP-034); the published page at release |
| FIX-3151 [D7](../../epics/FIX-3151/DECISIONS.md#d7) | **Superseded in part**: `teammates-admin` and `last-good.json` go to the app kit (accepted 2026-12-10). The restart by exit 75 is kept |
| FIX-3151 [D8](../../epics/FIX-3151/DECISIONS.md#d8), its [amendment](../../epics/FIX-3151/DECISIONS.md#d8-amend) | **Kept.** The opt-ins are read from `launchEnv`; the volume gains `HOME` |
| FIX-3151 ER-5 (nothing the app writes leaves the app folder) | **Kept**, unless the [open key question](DECISIONS.md#open-keys) is answered as recommended |
| FIX-3176 Decided: `setup`, `checks`, `user`, `workdir`, `harness` are `trustedOnly` | **Kept**, less `workdir`, which this removes |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| The `teammates` kit with `config` | `kit` · `defineKit`; FIX-3165 D5 | Composed: D5 names it. FIX-3179 declares it instead if it merges first |
| `createAppCli({ defaultPort })` | `app-cli` · `--port`, default `0` | Extends: a free port each start loses the address people keep |
| The app's old-layout names | `app-cli` · the `.fsdev` refusal | Extends that one check rather than a Teammates guard beside it |

| The debt | |
|---|---|
| **Removes** | Teammates' `settings`, `env-file`, `init`, `doctor`, `supervise`, `main`, `start`, `recover`, `admin*`, the folder half of `open.ts`, `ownWorkspace`, #6322's snapshot; the `workdir` and `port` settings; `TEAMMATES_WORKDIR`, `TEAMMATES_APP`, `TEAMMATES_PORT` |
| **Adds** | The old-layout list: permanent by design before 1.0 (BP-034); a shared helper is FIX-2352's. `serve` and `hash-password` routed by Teammates' own entry, beside `createAppCli`, until a command mount lands (FIX-3173's seam) |
| **Leaves** | `serve`'s gateway (pending the product owner); hand-written refusals with no shared helper (FIX-2352) |

**Net: down.** About 1,200 lines of copies go; two options and one list are added.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the app kit alone, no untrusted
command, the old layout refused. If wrong: Teammates 1.0 ships a second loader a cloned repository
can steer.

**[The debt](#whats-already-here-and-the-debt), net down:** Teammates' copies go; one
`createAppCli` option (`defaultPort`) and a refusal list come. If wrong: Teammates keeps
a copy and the closure's leg b fails.

1. **[D1](DECISIONS.md#d1) · Teammates works in the folder it opens; a folder that isn't a git
   repository becomes one on first start.** If wrong: someone's `teammates init ~/Documents`
   puts their documents under git.

**Open, returned to the EM** (each amends an approved rule):

- **[A command setting saved on the Settings screen: apply it, or wait for `init`?](DECISIONS.md#open-trust)**
  The one to weigh.
- **[A key typed into Teammates: the person's file, or the folder's?](DECISIONS.md#open-keys)**

Feature · `teammates` + `app` · large · epic [FIX-3151](../../epics/FIX-3151/SPEC.md)
