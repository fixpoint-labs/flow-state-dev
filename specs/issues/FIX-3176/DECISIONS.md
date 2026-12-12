# FIX-3176 · Decisions

[Spec](SPEC.md) · **Decisions**

The epic's D5, D7, D8, A1 and its contract are inputs here, not cards. Two calls are this
issue's own, and one is open for the owner.

## The tree

```mermaid
flowchart TD
  I["FIX-3176"] --> D1["D1 · one trust.json, keyed by real path · trust and plugin enables"]
  D1 -.->|"rejected · any clone of a trusted remote is trusted"| X1["key by repository remote"]
  I --> D2["D2 · launchEnv passed to the app"]
  D2 -.->|"rejected · a core field for two Teammates names"| X2["processEnvOnly on defineKit"]
  I --> O["Open · fsdev and an untrusted .env.local"]
  O -.->|"recommended"| O1["skip it, print the fix"]
  O -.->|"or"| O2["exempt fsdev's walk-up"]
```

<a name="d1"></a>
## D1 · One `trust.json`, keyed by real path, holds folder trust and plugin enables

| | |
|---|---|
| **Instead of** | Keying trust by the repository's identity (its remote URL or first commit), and a second file for FIX-3166's enables |
| **Because** | A1 binds trust to "the folder, not its content". A remote names every clone, a hostile fork included. A real path (after `realpath`) names this folder on this machine. Trust and a plugin enable are both "allowed by the host's OS user, for a path", so one file holds both, and no enable lives inside the folder it vouches for |
| **Locks in** | `~/.flow-state/trust.json` of the host's OS user: `{ "<real path>": { trusted?, grantedAt?, trustedOnlyHash?: { "<settings key>": "<hash>" }, plugins: { "<name>": { hash, enabledAt } } } }`. `trusted` is optional: the entry for the real path of `~/.flow-state` itself needs no grant. `trustedOnlyHash` is a map, one hash per kit's settings key, not one hash for the folder. `./host` exports `resolveTrust(workingRoot, kits)`, which reports `confirmed`, by settings key, `true` only while that kit's `trustedOnly` values still hash to what the grant recorded for its key, and `grantTrust(workingRoot, kits)`, which records, for each kit given, the hash of the values it showed the operator, replacing the earlier map (trust; epic [A1 (b)](../../epics/FIX-3165/DECISIONS.md#decided-trust)), `enablePlugin(scopePath, name, hash)` (FIX-3173's `add` calls it) and `readEnables(scopePath)` (FIX-3171's walk reads it). Moving a folder asks again. A changed `trustedOnly` value is held until `init` confirms again. A key the record has no hash for, a trusted record with no `trustedOnlyHash` included, reads as not confirmed (fails closed), and `grantTrust` always writes each kit's hash, of an empty set too: the rule for a missing field, not a migration, since `trust.json` first ships here (BP-034); unit-tested |

![D1, what a folder's trust attaches to: the folder's real path, chosen, beside the repository's remote URL. Decides it: a new clone of a trusted repository asks again by path and is trusted silently by remote. Price: a moved folder asks again](figures/d1-trust-key.svg)

It comes down to a new clone: keyed by remote, a fork of a trusted repository is trusted unseen.

**What would change my mind:** repositories routinely moving on disk, so the prompt teaches people to click through.

<a name="d2"></a>
## D2 · The host passes `launchEnv` to the app; an operator-only setting is read from it

| | |
|---|---|
| **Instead of** | A `processEnvOnly` field on core's `defineKit` that the loader refuses (this spec's first draft) |
| **Because** | #6322 keeps Teammates' plain-HTTP opt-ins safe with a launch snapshot taken before any loader runs. `readKeys` returns rather than writing `process.env`, so the host holds that snapshot anyway. A field on the framework-wide kit would serve two Teammates names and carry the app kit's `.env` rules into core |
| **Locks in** | `launchEnv`, the process environment snapshotted first, before any env file is read in the process, plus `--dotenv` (ER-3's operator channels), passed on `createAppCli`'s start hook (FIX-3181). It is the only process environment `readKeys` honours, and the moved loader never assigns `process.env`. No `.env` file the app finds reaches it. FIX-3169 reads `TEAMMATES_ALLOW_HTTP` and `TEAMMATES_SECURE_COOKIE` from it and deletes #6322's snapshot (FIX-3151 accepted, 2026-12-10). `readKeys` also takes its "process environment" from `launchEnv`, so values the host later writes into `process.env` never outrank a user file (D7) |

![D2, where an app reads a setting only the operator may set: launchEnv on the start hook, chosen, beside a processEnvOnly field on defineKit. Decides it: what the core kit carries. Tie: an agent writing the folder .env can't set the opt-in either way. Price: the app reads launchEnv, not process.env](figures/d2-launch-env.svg)

It comes down to what core's kit carries: nothing new, against a field for two names.

**What would change my mind:** many kits needing operator-only names; then a declared list on the host earns its place.

<a name="open"></a>
## Need your sign-off

### Does `fsdev run` read a `.env.local` in a repository nobody has trusted?

**Plain terms.** Today `fsdev run`, `serve`, `dev` and `benchmark` read every `.env.local` from the
working folder up to the root, in any repository. D7 says no found env file is read until the
folder is trusted. Once this issue moves the loader, `fsdev run` in a repository where nobody ran
`init --trust` stops reading its `.env.local`. That includes this repository, where `fsdev run` is
how contributors check a flow change.

**The trade-off.**
- **(a) Skip it, and say how to fix it.** fsdev prints one line naming the file and the fix:
  `fsdev init --trust` at the git root. Keys in `~/.flow-state/.env` keep working everywhere.
- **(b) Exempt fsdev's walk-up from the trust gate.** Nothing changes for anyone. A cloned
  repository's `.env.local` sets the key and the proxy fsdev runs with again.

**My recommendation: (a).** (b) reopens the hole the epic's round 2 and Codex's round-3 P1 closed: a
cloned file steers the key and every child's proxy. The fix is one command, once per repository.

**What would change my mind:** the break costing more than the hole, for example CI jobs that
can't run `init --trust`. Then (b), written as an exception.

**What being wrong costs:** with (a) wrongly, each fsdev user runs one command after the upgrade,
or moves keys to `~/.flow-state/.env`. With (b) wrongly, a cloned repository chooses fsdev's key and proxy.

![Open, for the owner: does fsdev read a .env.local in an untrusted folder? Recommended: skip it and print the fix. Or: exempt fsdev's walk-up. Decides it: a cloned repository's .env.local. Price: one init --trust per repository on upgrade](figures/open-fsdev-trust.svg)

It comes down to a cloned repository's `.env.local`: read, it chooses fsdev's key and proxy.

**Status, 2026-12-12:** not answered. #6331 built (a), the recommendation; choosing (b) changes
one function, `walkUpReadable` in `packages/app/src/keys.ts`.

The epic's reopened A1 is **[decided (b)](../../epics/FIX-3165/DECISIONS.md#decided-trust)**
(the owner, 2026-12-10): D1's entry gains `trustedOnlyHash` and `resolveTrust` checks it.

## Decided, not asked

- **Trust has one writer, `grantTrust`, and `init` (FIX-3181) is its only caller**, after a
  terminal confirmation or `--trust`. `kitSettings.write`, `writeKey`, `dataDir` and
  `enablePlugin` never record it, and a folder-scope write on an untrusted folder throws naming
  the folder (A1). The file is the host OS user's even on a multi-principal host (A1, D8).
- **`trust.json` writes are atomic:** temp file, then rename, under `acquireLock` beside it.
  Trust and enables share the file and the lock.
- **FIX-3176 owns every `loadEnvFiles` caller**: `resolve-runtime.ts` (`run`, `serve`, `dev`) and
  `commands/benchmark.ts`. Each calls `readKeys` with `walkUp: true` and fsdev's `--dotenv` paths.
- **`readKeys` returns `{ keys, refused: { name, file }[] }`** and takes `{ dotenv?, walkUp? }`,
  refining the contract's type. `doctor` (FIX-3181) prints `refused`.
- **The trust gate's convergence point is `ReadFrom.trust`.** Every reader of a folder file takes
  it: `kitSettings.read`/`readScope`, `readKeys`, and FIX-3171's walk. On an untrusted folder
  `read` returns the user file plus defaults for every `trustedOnly` field; `readScope` still shows
  the folder's value, read-only. A trusted folder's kit not `confirmed` is read the same way for
  its `trustedOnly` fields only (epic A1 (b)).
- **`trustedOnly` (was `hostCommand`) marks every field the host acts on with authority**: a
  command it spawns, an identity, a path it edits, the harness it runs. Teammates' `setup`,
  `checks`, `user`, `workdir` and `harness` are `trustedOnly`. This is stricter than A1's wording
  ("a command-valued setting"), not a change of its direction. The JSON Schema mark is
  `"x-fsd-trustedOnly": true`. It is exported from `./kit` because it is a declaration a plugin
  build imports; only `./host` reads it.
- **fsdev's prelude goes through `readKeys`.** `resolveRuntimeSource`'s prelude, `applyEnvFile`'s
  callers and `benchmark` take `launchEnv` first, call `readKeys`, and in single-principal mode
  apply the result to `process.env` once, at one site, after the snapshot.
- **Single- and multi-principal start-up are FIX-3181's** (`createAppCli({ principals })`). This
  issue gives it `readKeys({ workingRoot, principal, trust })`; it never writes `process.env` itself.
- **Settings writes are atomic and serialized**: `acquireLock` on a lock file beside the target
  `settings.json`, read, replace the one key, `atomicWriteFile`. The read merge is `deepMerge`,
  user then folder, then the kit's schema validates. `write` replaces the key's value in one scope;
  it does not deep-merge a partial value into it (the contract).
- **The proxy names live once**, `PROXY_ENV_NAMES` from `@flow-state-dev/core/harness`, which
  `HARNESS_BASE_PASS` and `FOLDER_ENV_REFUSED.names` both spread.
- **The names module, `@flow-state-dev/core/flow-state-dir`**, holds `FLOW_STATE_DIR`,
  `SETTINGS_FILE`, `ENV_FILE`, `DATA_DIR`, `TRUST_FILE` and `flowStateDataPath(root, app)`, the pure
  half of `dataDir` (no write). `dataDir` adds the `data/.gitignore` write. ER-1's check is FIX-3177's.
- **Glossary:** this PR adds *Folder trust* (`published: false`) to `docs/contributing/glossary.mjs`.
  API identifiers (`kitSettings`, `trustedOnly`, `launchEnv`, `createAppCli`, `uiSlotValue`) are not
  glossary terms; their names are the contract's and the READMEs'.

## Implementer notes

- **Detect `trustedOnly` by shape, not by zod identity** (review N1). An npm install can hold
  several copies of zod (FIX-3157), so `instanceof` and a zod brand fail across packages.
- **Check FIX-2689** (workspace children don't inherit host secrets) against single-principal
  start-up, which applies keys to `process.env`.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Keep Teammates' `settings.ts` as is and wrap it | A second declarer beside a kit's `config` (epic D5) |
| A `dotenv` dependency | `node:util`'s `parseEnv` already parses, and Teammates uses it |
| Trust recorded by a folder-scope write | A1: trust is granted only by confirmation |
| `processEnvOnly` on `defineKit` | D2 |
| A second file for plugin enables | D1 |

## Analysis

2026-12-10 · watermark 2026-12-10 (epic merged) · the set's independent review on #6328 (PR comment 7598492484).
**Right approach, with changes.** Reuse: D2 reuses #6322's snapshot rather than a core field; D1
shares one allow file with FIX-3166; the proxy names reuse `HARNESS_BASE_PASS`. Prior art: direnv
keys `allow` by path and content hash, which is evidence for the epic's reopened A1 (b). Concerns:
the `fsdev` upgrade break, now the open ask.

## How it got here

- **Draft** — framed as the folder's readers in one package; built the epic's contract on
  fsdev's loader and Teammates' settings; added `processEnvOnly` on the EM's call.
- **Round 1** — `processEnvOnly` replaced by `launchEnv` (D2); trust and plugin enables share
  `trust.json` (D1, confirmed with FIX-3166); FIX-3176 took every `loadEnvFiles` caller, and the
  `fsdev` break became an owner ask; `readKeys` returns `refused`; per-principal keys moved to
  FIX-3181's resolver. On Cursor's security review: `hostCommand` became `trustedOnly` and covers
  identity, edited paths and the harness; `launchEnv` is taken before any env file is read.
- **Amendment, #6339 (2026-12-10)** — the owner answered the epic's reopened A1 with (b): D1's
  entry gains `trustedOnlyHash`, `resolveTrust` and `grantTrust` take the kits, and the goal check
  gains the changed-`setup` leg and its control.
- **Amendment, 2026-12-12** — recorded what #6331 shipped: `trustedOnlyHash` is a map by settings
  key, and `resolveTrust` reports `confirmed` per key rather than one `trustedOnlyChanged`.
