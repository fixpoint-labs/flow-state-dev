# FIX-3176 · Decisions

[Spec](SPEC.md) · **Decisions**

The epic's D5, D7, D8, A1 and its contract are inputs here, not cards. Two calls are this
issue's own.

## The tree

```mermaid
flowchart TD
  I["FIX-3176"] --> D1["D1 · trust keyed by the folder's real path"]
  D1 -.->|"rejected · any clone of a trusted remote is trusted"| X1["key by repository remote"]
  I --> D2["D2 · a kit names process-env-only keys"]
  D2 -.->|"rejected · a trusted folder's .env could flip them"| X2["only the epic's refused list"]
```

<a name="d1"></a>
## D1 · A folder's trust is keyed by its resolved real path; each entry is an object

| | |
|---|---|
| **Instead of** | Keying trust by the repository's identity (its remote URL or first commit) |
| **Because** | A1 binds trust to "the folder, not its content". A remote names every clone, a hostile fork included, so trusting one would trust them all. A real path (after `realpath`) names this folder on this machine, and a symlink to it reads as the same folder |
| **Locks in** | `~/.flow-state/trust.json` of the host's OS user: `{ folders: { "<real path>": { grantedAt } } }`. Moving or renaming a folder asks again. Each entry is an object, so the epic's open (b), a hash over `hostCommand` values, adds a field rather than a new file |

![D1, what a folder's trust attaches to: the folder's real path, chosen, beside the repository's remote URL. Decides it: a new clone of a trusted repository asks again by path and is trusted silently by remote. Price: a moved folder asks again](figures/d1-trust-key.svg)

It comes down to a new clone: keyed by remote, a fork of a trusted repository is trusted unseen.

**What would change my mind:** repositories routinely moving on disk, so the prompt teaches people to click through.

<a name="d2"></a>
## D2 · A kit declares the keys only the operator may set: `processEnvOnly`, beside `configSchema`

| | |
|---|---|
| **Instead of** | Only the epic's `FOLDER_ENV_REFUSED` (proxies, base URLs), which gates found files and only until trust |
| **Because** | FIX-3151's #6322 reads Teammates' plain-HTTP opt-ins (`TEAMMATES_ALLOW_HTTP`, `TEAMMATES_SECURE_COOKIE`) only from the process environment. Anything that writes the folder, an agent included, writes a trusted folder's `.env`, and trust can't tell who wrote it. FIX-3169 moves Teammates onto this loader and must keep that guard |
| **Locks in** | `defineKit({ processEnvOnly: [...] })`, exposed on the factory beside `configSchema`. `readKeys(from, { processEnvOnly })` never takes those names from the user `.env`, the folder `.env` or the `.env.local` walk-up, trusted or not; a skipped name is reported with its file. The process environment and `--dotenv` stay the operator's (epic ER-3). Every app on the loader honours it; FIX-3169 is the first consumer |

![D2, which names only the operator may set: names a kit declares process-env only, chosen, beside only the proxy and base-URL list. Decides it: an agent writing a trusted folder's .env can't turn plain HTTP on. Price: such a name is set only in the shell, a unit file or a --dotenv file](figures/d2-process-env-only.svg)

It comes down to an agent writing the folder's `.env`: trust can't stop it, so the name must.

**What would change my mind:** the host proving who wrote a file; then trust, not a name list, would decide.

## Decided, not asked

- **Trust has one writer, `grantTrust`, and `init` (FIX-3181) is its only caller**, after a
  terminal confirmation or `--trust`. `kitSettings.write`, `writeKey` and `dataDir` never record
  it, and a folder-scope write on an untrusted folder throws naming the folder (A1). The record
  is the host OS user's even on a multi-principal host (A1, D8).
- **The trust gate's convergence point is `ReadFrom.trust`.** Every reader of a folder file
  takes it: `kitSettings.read`/`readScope`, `readKeys`, and FIX-3171's walk. On an untrusted
  folder `kitSettings` reads `settings.json` but every `hostCommand` field keeps the user file's
  value or the default. `hostCommand` marks the schema (a zod brand read by `read`); the
  repository check (ER-3's, extended) fails a spawn of a config value whose field is not marked.
  Teammates' `setup` and `checks` are the two today.
- **Settings writes are atomic and serialized.** `write` takes `acquireLock` on a lock file
  beside the target `settings.json`, reads it, replaces the one key, and writes through
  `atomicWriteFile` (temp file, rename). Two writers never lose each other's keys.
- **The merge is `deepMerge`, user then folder**, then the kit's schema validates the result.
  Arrays replace, as `deepMerge` does. `write` replaces the key's value in one scope, as the
  contract says; it does not deep-merge a partial value into it.
- **`readKeys` returns; it does not write `process.env`.** The host applies the result once at
  start (FIX-3181). The precedence is the contract's, and fsdev's `--dotenv` stays the flag name.
- **Absence is tagged in the per-principal path**, through `scopeFolder`'s segment encoder, so a
  missing org and an org named like a placeholder never share a directory (D8).
- **The names module is `@flow-state-dev/core/flow-state-dir`** with `FLOW_STATE_DIR`,
  `SETTINGS_FILE`, `ENV_FILE`, `DATA_DIR`, `TRUST_FILE`. ER-1's check is FIX-3177's.
- **The glossary entries for this set's terms already exist** (`published: false`). This PR adds
  one, *Folder trust* (the record, its one grant, and that it is the host OS user's, not a
  settings scope), and edits *Settings scope* only if its wording drifts (ER-7).

## Considered and dropped

| Alternative | Why not |
|---|---|
| Keep Teammates' `settings.ts` as is and wrap it | A second declarer beside a kit's `config` (epic D5) |
| A `dotenv` dependency | `node:util`'s `parseEnv` already parses, and Teammates uses it |
| Trust recorded by a folder-scope write | A1: trust is granted only by confirmation |
| `processEnvOnly` as a host option, not a kit field | The kit owns the names its config reads; a host option would be repeated by every app that installs the kit |

<a name="open"></a>
## Open

- **The epic's [reopened A1](../../epics/FIX-3165/DECISIONS.md#open)** (pending the owner):
  hash the `hostCommand` values into the trust record so a change re-prompts. This spec builds
  A1 as merged. D1's entry is an object, so answer (b) adds a `commandsHash` field and a check
  in `resolveTrust`; nothing here precludes it.

## Analysis

2026-12-10 · watermark 2026-12-10 (epic merged) · run over the spec set, not per member ([the PR](#how-it-got-here)).
**Right approach.** Reuse: every *Adds* row extends `load-env.ts`, `env-file.ts`, kit `config` or
`scopeFolder`, except the trust record, which is new by A1. Prior art: VS Code's workspace trust
and Claude Code's folder trust key by path, as D1. Other shapes: a trust file in the folder
(rejected by A1: the folder can't vouch for itself). Concerns: the A1 reopen, recorded above.

## How it got here

- **Draft** — framed as the folder's readers in one package; built the epic's contract on
  fsdev's loader and Teammates' settings; added `processEnvOnly` on the coordinator's EM call.
