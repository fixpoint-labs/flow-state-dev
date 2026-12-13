# FIX-3176 · App kit: the `.flow-state/` folder — scopes, settings, keys and each app's data folder

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **builds a new app on FSD** | Copies Teammates' `settings.ts` and `env-file.ts` | Declares a kit with a zod `config`; `createAppCli` (FIX-3181) reads it from `.flow-state/settings.json` → the kit's name, user file then folder. A host that is not an app calls `kitSettings` and `readKeys` itself |
| **clones a repository that holds a `.flow-state/`** | n/a | Its `settings.json` is read, and nothing else: no folder `.env`, no `.env.local`, and no setting the host acts on with authority (a command, who the server acts as, the folder it edits, the harness), until they confirm trust once |
| **pulls a commit that changes a trusted folder's `setup`** | n/a | The folder keeps loading, but the new `setup` (and any changed `trustedOnly` value) is not applied until they confirm again with `init` or `init --trust`; until then the user file's value or the default is used |
| **keeps their model key in `~/.flow-state/.env`** | A repository's `.env.local` read first replaces it | Their key wins over any file the repository ships; a found file only fills names still unset, never a name in `FOLDER_ENV_REFUSED` (`packages/app/src/keys.ts`). It works in every folder, trusted or not |
| **runs `fsdev run` with keys in a repository's `.env.local`** | The walk-up reads it, in any repository | Shipped as (a) in #6331: until the folder is trusted, it is skipped, with one line naming the file and the fix (`fsdev init --trust` at the git root; `fsdev/src/load-keys.ts`). The owner chose this on 2026-12-12 ([D3](DECISIONS.md#d3)) |
| **runs Teammates over plain HTTP on purpose** | Sets `TEAMMATES_ALLOW_HTTP` in the shell (#6322, draft) | The same: Teammates reads it from `launchEnv`, which no `.env` file reaches |
| **serves several users from one host** | n/a | Each principal's settings and keys sit in their own directory, and each model call uses its own principal's key (FIX-3181's multi-principal mode) |

## The goal, and how we'll know it's met

**An app reads its settings, keys and data folder from `.flow-state/` through one package, and a
folder it has not been told to trust can't change its keys, its commands or another user's files.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's: "an app built on FSD boots from a `.flow-state/` folder through the app kit alone" ([epic goal](../../epics/FIX-3165/SPEC.md#the-goal-and-how-well-know-its-met)); every sibling and FIX-3166/FIX-3169 build on these APIs |
| **Smaller, and rejected** | "Teammates' `settings.ts` moved into a package." Meets the move and keeps round 1's holes: a cloned `.env` that replaces the person's key, one user directory for every principal |
| **Bigger, and not this issue's** | The host, `init`, the CLI and the per-request key resolver (FIX-3181); the walk of `plugins/` (FIX-3171); Teammates' swap (FIX-3169) |
| **Not done if** | A unit test passes on a hand-built env and the real loader still reads `.env.local` first · `fsdev run` still calls its own walk-up · a value from an env file is in `process.env` before `launchEnv` is taken · a folder-scope write records trust · a `trustedOnly` field (`setup`, `checks`, `user`, `workdir`, `harness`) is read from an untrusted folder, or from a trusted one whose `trustedOnly` values changed since the grant · a multi-principal read without a principal falls back to `~/.flow-state/` |

```mermaid
flowchart LR
  F["a temp working root · hostile .flow-state/.env and .env.local"] --> R["readKeys and kitSettings.read · the real loader"]
  U["a user .env with OPENAI_API_KEY"] --> R
  R -->|"user key kept · proxy refused and reported · command from user file · changed setup held"| P["PASS"]
  S["a trusted root · setup changed after grantTrust"] --> R
  M["two principals on one host"] --> W["writeKey then readKeys"]
  W -->|"second reads none of the first"| P
  C["control · discovered files read first, no trust gate"] -.->|"must FAIL on the user key"| R
```

The check reads what the loader returns and what is on disk, never a mocked env.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/folder-keys-and-settings/` · no model · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | On an untrusted root: `keys.OPENAI_API_KEY` is the user file's; `https_proxy` and `OPENAI_BASE_URL` absent; `read` returns the user file's or the default `setup`, `user` and `workdir`, never the hostile folder's (`readScope` still shows them); an `.env.local` with `TEAMMATES_ALLOW_HTTP=1` never appears in `launchEnv`; under the owner's answer (a), `fsdev run` prints the skip line and does not read `.env.local`; under (b), it reads `.env.local` and the check asserts the walk-up is exempt from trust. On a trusted root: the folder `.env` fills only unset names, and each refused name is in `refused` with its file. Two principals: the second reads none of the first's settings or keys after a `writeKey`. A trusted root changes `setup` after the grant → `read` does not return the new `setup`; re-running `init --trust` accepts it |
| **Input** | A temp working root with every file planted. A different key name, or a trusted root, must pass too |
| **Anti-game** | Assert on `readKeys`'s return and the files on disk, never on a helper's filter |
| **Control that must fail** | `GOAL_CONTROL=no-trust-gate` (discovered files read first, unrestricted) must FAIL on "`keys.OPENAI_API_KEY` is the user file's". `GOAL_CONTROL=no-trusted-only-hash` (`resolveTrust` ignores `trustedOnlyHash`) must FAIL on "`read` does not return the new `setup`" |

## What changes

```mermaid
flowchart LR
  subgraph today["Today"]
    T1["teammates.json"]
    T2[".teammates/"]
    T3[".env.local · read first"]
    T4["fsdev load-env.ts · walk-up · run, serve, benchmark"]
  end
  subgraph after["After · @flow-state-dev/app/host"]
    A1["resolveScopes · user then folder"]
    A2["kitSettings · settings.json → kit name"]
    A3["readKeys · keys and refused · trust-gated"]
    A4["dataDir · one data root per app"]
    A5["trust.json · trust and plugin enables"]
  end
  T1 --> A2
  T2 --> A4
  T3 --> A3
  T4 --> A3
```

Four ad-hoc readers become five functions in one package, and the trust file is new.

**What a host that is not an app writes** (an app gets all of it from `createAppCli`):

```diff
- import { appSettings } from "./server/settings.ts";      // teammates.json + .env.local
- const settings = appSettings(appDir);
+ import { kitSettings, readKeys, resolveTrust } from "@flow-state-dev/app/host";
+ import { trustedOnly } from "@flow-state-dev/app/kit";  // a declaration, so a plugin build imports it
+ const kit = defineKit({
+   name: "teammates",
+   config: z.object({ model: z.string().optional(), setup: trustedOnly(z.string()).optional() }),
+ });
+ const from = { workingRoot, trust: await resolveTrust(workingRoot, [kit]) };
+ const settings = await kitSettings(kit).read(from);
+ const { keys, refused } = await readKeys(from, { dotenv: argv.dotenv, walkUp: false });
```

**Docs:** the epic's one story, "start an app from a folder: `init`, `start`, and what
`.flow-state/` holds", is this issue's changeset: a new guide under Guides, beside the app
starters, plus a new `packages/app/README.md`. The changeset also names the `fsdev` break: an
untrusted repository's `.env.local` is skipped until `fsdev init --trust`. Pages are written at release.

## What stays as it is

- `TEAMMATES_*` overrides stay Teammates' own, applied over `read` (the contract).
- fsdev's `--dotenv` flag and its order; the launch environment always wins.
- Teammates itself: its swap onto these APIs is FIX-3169's.
- No local, git-ignored settings scope ([epic, decided in review](../../epics/FIX-3165/DECISIONS.md#decided-in-review)).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| fsdev `load-env.ts` and its callers, `resolve-runtime.ts` (`run`, `serve`, `dev`) and `commands/benchmark.ts` | **Extends and moves** into `./host`; every caller reads keys through `readKeys`, trust-gated |
| Teammates `server/env-file.ts` (`parseEnv`, `updateEnvFile`, `envLine`) | **Folds in**: `writeKey` keeps its line-preserving update and 0600 write. Its copy is deleted in FIX-3169 |
| Teammates `server/settings.ts` (schema, `SettingsError`, `atomicWriteFile`) | **Extracted** as `kitSettings`; the schema becomes the `teammates` kit's `config` (FIX-3169) |
| `defineKit`'s `config` (`core/src/kit/define-kit.ts`) | **Extends**: the factory exposes `configSchema` |
| `scopeFolder`'s encoder (`workspace/src/segments.ts`) | **Builds on** for the per-principal user scope; adds the tenant- and org-keyed path beside it (epic D8) |
| `HARNESS_BASE_PASS` (`core/src/helpers/harness-env.ts`) | **Shares one constant** with `FOLDER_ENV_REFUSED.names`: the proxy names, listed once |
| `atomicWriteFile`, `deepMerge`, `acquireLock` | **Reused** for writes and the user-then-folder merge |
| FIX-3166's plugin enable (ER-3, ER-7) | **Shares the file**: `trust.json` holds folder trust and plugin enables (the seam, confirmed by both) |
| #6322 (FIX-3155, draft): Teammates' plain-HTTP opt-ins from a launch snapshot | **Generalised** as the host's `launchEnv` ([D2](DECISIONS.md#d2)); FIX-3169 deletes the snapshot |
| [FIX-3163](https://linear.app/fixpoint-labs/issue/FIX-3163): `fsdev` app mode reads `.env.local` from parent folders | **Closed** here: the walk-up is trust-gated |
| Whatever else reads settings or keys from a folder | **Two**: the two above. Searched `parseEnv`, `applyEnvFile`, `dotenv`, `settings.json`, `readFileSync(.*\.env` across `packages/`. This makes them one |
| Epic [D5](../../epics/FIX-3165/DECISIONS.md#d5), [D7](../../epics/FIX-3165/DECISIONS.md#d7), [D8](../../epics/FIX-3165/DECISIONS.md#d8), [A1](../../epics/FIX-3165/DECISIONS.md#decided-trust), the [contract](../../epics/FIX-3165/DECISIONS.md#the-contract-fix-3169-and-fix-3166-build-against) | **Kept**; `readKeys` returns `{ keys, refused }` and takes `dotenv` and `walkUp` (a refined type, as the contract allows) |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| `@flow-state-dev/app` (`./host`, `./kit`) | fsdev, workforce | Epic D2 |
| `@flow-state-dev/core/flow-state-dir` (names and `dataDir`'s path half) | Scattered `.fsdev` joins | Names and one pure path function, for lower packages (ER-1, FIX-3177's engine fallback) |
| `resolveScopes`, `dataDir` | Kit `directory`; `scopeFolder` | Composed: `dataDir` is a root; per-principal paths below it stay `scopeFolder`'s (ER-9) |
| `kitSettings` | Teammates `settings.ts`; kit `config` | Extends: one declarer (ER-8) |
| `readKeys`, `writeKey`, `FOLDER_ENV_REFUSED` | `load-env.ts`, `env-file.ts`, `HARNESS_BASE_PASS` | Extends the one loader (ER-3) |
| `launchEnv` | #6322's snapshot | Reuses its idea at the host ([D2](DECISIONS.md#d2)) |
| `trustedOnly`; `trust.json` with `resolveTrust`, `grantTrust`, `enablePlugin`, `readEnables` | FIX-3166's enable record | One allow file for both ([D1](DECISIONS.md#d1)); `trustedOnly` new (searched `trust`, `command`, `spawn` markers) |

| The debt | |
|---|---|
| **Removes** | fsdev's own loader and its untrusted walk-up (moved, not copied); through FIX-3169, Teammates' `settings.ts`, `env-file.ts` and #6322's snapshot |
| **Adds** | One package and a core subpath (epic). An upgrade break for `fsdev` users with keys in `.env.local`, named in the changeset ([D3](DECISIONS.md#d3)) |
| **Leaves** | `TEAMMATES_*` overrides; config shared across apps (epic) |

**Net: down.** Two folder readers, two `.env` loaders and two allow records become one each.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the folder APIs, with the
trust gate on every caller, `fsdev` included, and per-principal user scope, on the real loader.
If wrong: every sibling builds on a loader a cloned file can steer.

**[The debt](#whats-already-here-and-the-debt), net down:** one loader, one settings reader and one
allow file. If wrong: Teammates keeps its copy (the closure's leg b catches it).

1. **[D1](DECISIONS.md#d1) · One `trust.json`, keyed by real path, holds folder trust and plugin enables.**
   If wrong: a moved folder asks again, or a clone of a trusted repository is trusted unseen.
2. **[D2](DECISIONS.md#d2) · The host passes `launchEnv` to the app; no field on `defineKit`.**
   If wrong: each app that needs an operator-only setting reads `launchEnv` by hand.
3. **[D3](DECISIONS.md#d3) · `fsdev` skips an untrusted repository's `.env.local` and prints the fix** (owner, 2026-12-12).
   If wrong: each fsdev user runs `init --trust` once per repository for nothing.

The epic's reopened A1 is [decided (b)](../../epics/FIX-3165/DECISIONS.md#decided-trust): D1's entry carries `trustedOnlyHash`.

Feature · `app` (new) + `core` + `fsdev` · large · epic FIX-3165
