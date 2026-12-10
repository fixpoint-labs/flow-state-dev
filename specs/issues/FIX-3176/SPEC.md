# FIX-3176 · App kit: the `.flow-state/` folder — scopes, settings, keys and each app's data folder

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **builds a new app on FSD** | Copies Teammates' `settings.ts` and `env-file.ts` | Declares a kit with a zod `config`; `kitSettings(kit)` reads it from `.flow-state/settings.json` → the kit's name, user file then folder |
| **clones a repository that holds a `.flow-state/`** | n/a | Its `settings.json` is read, and nothing else: no folder `.env`, no `.env.local`, no command setting, until they confirm trust once |
| **keeps their model key in `~/.flow-state/.env`** | A repository's `.env.local` read first replaces it | Their key wins over any file the repository ships; a found file only fills names still unset, never a proxy or a base URL |
| **runs Teammates over plain HTTP on purpose** | Sets `TEAMMATES_ALLOW_HTTP` in the process environment (#6322) | The same, and still only there: an agent that writes it into any `.env` the app finds is ignored |
| **serves several users from one host** | n/a | Each principal's settings and keys sit in their own directory; the second never reads the first's |

## The goal, and how we'll know it's met

**An app reads its settings, keys and data folder from `.flow-state/` through one package, and a
folder it has not been told to trust can't change its keys, its commands or another user's files.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's: "an app built on FSD boots from a `.flow-state/` folder through the app kit alone" ([epic goal](../../epics/FIX-3165/SPEC.md#the-goal-and-how-well-know-its-met)); every sibling and FIX-3166/FIX-3169 build on these APIs |
| **Smaller, and rejected** | "Teammates' `settings.ts` moved into a package." Meets the move and keeps round 1's holes: a cloned `.env` that replaces the person's key, one user directory for every principal |
| **Bigger, and not this issue's** | The host, `init` and the CLI (FIX-3181); the walk of `plugins/` (FIX-3171); Teammates' swap (FIX-3169) |
| **Not done if** | A unit test passes on a hand-built env and the real loader still reads `.env.local` first · a folder-scope write records trust · a `hostCommand` field is read from an untrusted folder · a multi-principal read without a principal falls back to `~/.flow-state/` |

```mermaid
flowchart LR
  F["a temp working root · hostile .flow-state/.env and .env.local"] --> R["readKeys and kitSettings.read · the real loader"]
  U["a user .env with OPENAI_API_KEY"] --> R
  R -->|"user key kept · proxy refused · process-env-only unset · command from user file"| P["PASS"]
  M["two principals on one host"] --> W["writeKey then readKeys"]
  W -->|"second reads none of the first"| P
  C["control · discovered files read first, no trust gate"] -.->|"must FAIL on the user key"| R
```

The check reads what the loader returns and what is on disk, never a mocked env.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/folder-keys-and-settings/` · no model · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | On an untrusted root: `OPENAI_API_KEY` is the user file's; `https_proxy` and `OPENAI_BASE_URL` unset; `setup` the user file's. On a trusted root: the folder `.env` fills only unset names, a refused name is reported with its file. A name a kit declares process-env-only, present in every env file the app finds and absent from the process environment, resolves as unset. Two principals: the second reads none of the first's settings or keys after a `writeKey` |
| **Input** | A temp working root with every file planted. A different key name, or a trusted root, must pass too |
| **Anti-game** | Assert on `readKeys`'s return and the files on disk, never on a helper's filter |
| **Control that must fail** | `GOAL_CONTROL=no-trust-gate` (discovered files read first, unrestricted) must FAIL on "`OPENAI_API_KEY` is the user file's" |

## What changes

```mermaid
flowchart LR
  subgraph today["Today"]
    T1["teammates.json"]
    T2[".teammates/"]
    T3[".env.local · read first"]
    T4["fsdev load-env.ts · walk-up"]
  end
  subgraph after["After · @flow-state-dev/app/host"]
    A1["resolveScopes · user then folder"]
    A2["kitSettings · settings.json → kit name"]
    A3["readKeys · process, --dotenv, user, then found files"]
    A4["dataDir · one data root per app"]
    A5["trust record · ~/.flow-state/"]
  end
  T1 --> A2
  T2 --> A4
  T3 --> A3
  T4 --> A3
```

Four ad-hoc readers become five functions in one package, and the trust record is new.

**What an app writes:**

```diff
- import { appSettings } from "./server/settings.ts";      // teammates.json + .env.local
- const settings = appSettings(appDir);
+ import { kitSettings, readKeys, resolveTrust } from "@flow-state-dev/app/host";
+ import { hostCommand } from "@flow-state-dev/app/kit";
+ const kit = defineKit({
+   name: "teammates",
+   config: z.object({ model: z.string().optional(), setup: hostCommand(z.string()).optional() }),
+   processEnvOnly: ["TEAMMATES_ALLOW_HTTP", "TEAMMATES_SECURE_COOKIE"],
+   ...
+ });
+ const from = { workingRoot, trust: await resolveTrust(workingRoot) };
+ const settings = await kitSettings(kit).read(from);
+ const keys = await readKeys(from, { processEnvOnly: kit.processEnvOnly });
```

**Docs:** the epic's one story, "start an app from a folder: `init`, `start`, and what
`.flow-state/` holds", is this issue's changeset: a new guide under Guides, beside the app
starters, plus a new `packages/app/README.md`. The pages are written at release.

## What stays as it is

- `TEAMMATES_*` overrides stay Teammates' own, applied over `read` (the contract).
- fsdev's `--dotenv` flag and its order; the process environment always wins.
- Teammates itself: its swap onto these APIs is FIX-3169's.
- No local, git-ignored settings scope ([epic, decided in review](../../epics/FIX-3165/DECISIONS.md#decided-in-review)).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| fsdev `load-env.ts` (`applyEnvFile`, `loadEnvFiles`, `loadExplicitEnvFiles`) | **Extends and moves** into `./host`; fsdev imports it from there (epic D2) |
| Teammates `server/env-file.ts` (`parseEnv`, `updateEnvFile`, `envLine`) | **Folds in**: `writeKey` keeps its line-preserving update and 0600 write. Its copy is deleted in FIX-3169 |
| Teammates `server/settings.ts` (schema, `SettingsError`, `atomicWriteFile`) | **Extracted** as `kitSettings`; the schema becomes the `teammates` kit's `config` (FIX-3169) |
| `defineKit`'s `config` (`core/src/kit/define-kit.ts`) | **Extends**: the factory exposes `configSchema` and `processEnvOnly` |
| `scopeFolder`'s encoder (`workspace/src/segments.ts`) | **Builds on** for the per-principal user scope; adds the tenant- and org-keyed path beside it (epic D8) |
| `atomicWriteFile` (`engine/src/utils/atomic-write.ts`), `deepMerge` (`core/src/helpers/deep-merge.ts`), `acquireLock` (`workspace/src/lock.ts`) | **Reused** for writes and the user-then-folder merge |
| Whatever else reads settings or keys from a folder | **Two**: the two above. Searched `parseEnv`, `applyEnvFile`, `dotenv`, `settings.json`, `readFileSync(.*\.env` across `packages/`. This makes them one |
| Epic [D5](../../epics/FIX-3165/DECISIONS.md#d5), [D7](../../epics/FIX-3165/DECISIONS.md#d7), [D8](../../epics/FIX-3165/DECISIONS.md#d8), [A1](../../epics/FIX-3165/DECISIONS.md#decided-trust), the [contract](../../epics/FIX-3165/DECISIONS.md#the-contract-fix-3169-and-fix-3166-build-against) | **Kept**; this builds them. `readKeys` gains an optional `processEnvOnly` (a refined type, as the contract allows) |
| FIX-3151 #6322: Teammates' plain-HTTP opt-ins read only from the process environment | **Kept and generalised** as a kit's `processEnvOnly` ([D2](DECISIONS.md#d2)) |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| `@flow-state-dev/app` (`./host`, `./kit`) | fsdev, workforce | Epic D2 |
| `@flow-state-dev/core/flow-state-dir` | Scattered `.fsdev` joins | Names only, for lower packages (ER-1) |
| `resolveScopes`, `dataDir` | Kit `directory`; `scopeFolder` | Composed: `dataDir` is a root; per-principal paths below it stay `scopeFolder`'s (ER-9) |
| `kitSettings` | Teammates `settings.ts`; kit `config` | Extends: one declarer (ER-8) |
| `readKeys`, `writeKey`, `FOLDER_ENV_REFUSED` | `load-env.ts`, `env-file.ts` | Extends the one loader (ER-3) |
| `processEnvOnly` on a kit | `FOLDER_ENV_REFUSED` | Extends the same refusal, per kit, for every found file ([D2](DECISIONS.md#d2)) |
| `hostCommand`, the trust record (`resolveTrust`, `grantTrust`) | none: searched `trust`, `trusted` across `packages/` | New, decided by A1 |

| The debt | |
|---|---|
| **Removes** | fsdev's own loader (moved, not copied) and, through FIX-3169, Teammates' `settings.ts` and `env-file.ts` |
| **Adds** | One package and a core subpath (epic). Two refusal lists, `FOLDER_ENV_REFUSED` and per-kit `processEnvOnly`, read by one check: permanent by design, they refuse different files |
| **Leaves** | `TEAMMATES_*` overrides; config shared across apps (epic) |

**Net: down.** Two folder readers and two `.env` loaders become one each.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the folder APIs, with the
trust gate, per-principal user scope and key order working on the real loader. If wrong: every
sibling builds on a loader a cloned file can steer.

**[The debt](#whats-already-here-and-the-debt), net down:** one loader and one settings reader
where there were two of each. If wrong: Teammates keeps its copy (FIX-3169's closure leg b catches it).

1. **[D1](DECISIONS.md#d1) · Trust attaches to the folder's real path, one object per entry.**
   If wrong: a moved folder asks again, or a clone of a trusted repository is trusted unseen.
2. **[D2](DECISIONS.md#d2) · A kit names keys only the operator may set (`processEnvOnly`).**
   If wrong: Teammates' plain-HTTP switch can be turned on by anything that writes a `.env`.

**Open:** the epic's [reopened A1](../../epics/FIX-3165/DECISIONS.md#open), not this spec's;
the record's shape leaves room for its answer ([Open](DECISIONS.md#open)). D2 is the one to weigh.

Feature · `app` (new) + `core` + `fsdev` · large · epic FIX-3165
