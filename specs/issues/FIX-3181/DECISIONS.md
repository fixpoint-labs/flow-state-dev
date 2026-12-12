# FIX-3181 · Decisions

[Spec](SPEC.md) · **Decisions**

Epic D2 and ER-5 decide one host and one restart parent, in the kit; A1 decides that `init` grants
trust only on confirmation. Two calls are this issue's.

## The tree

```mermaid
flowchart TD
  I["FIX-3181"] --> D1["D1 · start opens here if it has .flow-state, else the app's folder"]
  D1 -.->|"rejected · opens wherever the shell is"| X1["always the current directory"]
  I --> D2["D2 · restart on exit 75 always · files only under --watch"]
  D2 -.->|"rejected · a pull restarts a running install"| X2["watch files everywhere"]
```

<a name="d1"></a>
## D1 · `start` with no folder opens the current directory if it holds `.flow-state/settings.json`, else the app's default folder

| | |
|---|---|
| **Instead of** | Always the current directory |
| **Because** | An installed app (`npx @flow-state-dev/teammates start`) is run from any shell; opening wherever that is would create a stray folder or ask to trust one nobody meant. A repository with a `.flow-state/settings.json` is opened in place. The test is the settings file, not the folder: FIX-3177 creates `.flow-state/data/` wherever fsdev or an app has run, coding checkouts included |
| **Locks in** | `createAppCli({ defaultFolder })`; `start` and `open` read it, and the banner names the folder it opened. `init` with no folder writes the default folder |

![D1, which folder start opens when none is named: here if it has .flow-state, else the app's own, chosen, beside always the current directory. Decides it: start from a random shell opens your app. Price: two places to look, so the banner names the folder](figures/d1-default-folder.svg)

It comes down to a `start` from a random shell: it should open your app, not a new folder.

**What would change my mind:** apps that always run inside a repository; then the current directory is the only answer.

<a name="d2"></a>
## D2 · The one restart parent restarts on exit 75 always, and on a file change only under `--watch`

| | |
|---|---|
| **Instead of** | Watching files and restarting on a change everywhere, `start` included |
| **Because** | `start` runs installs with coding runs in flight; a `git pull` that touches a watched file would restart it mid-run. `dev-watch.ts` already gates watching on `--watch`, loopback only |
| **Locks in** | `start` never watches files. A Settings save that needs a restart exits 75 (FIX-3154), and the parent starts the child again with the same ports |

![D2, when the restart parent restarts: exit 75 always and file changes only in dev, chosen, beside both everywhere. Decides it: a git pull on a running install doesn't restart it. Price: one flag the parent carries](figures/d2-restart.svg)

It comes down to a `git pull` on a running install: it must not restart coding runs.

**What would change my mind:** installs edited live the way dev is; then `start` watches too.

## Decided, not asked

- **`init` asks to trust** on a terminal ("Trust this folder? Its settings, keys and commands
  will be used"), calls FIX-3176's `grantTrust` only on yes, and needs `--trust` without a
  terminal. Without either, the folder stays untrusted and `init` prints how to trust it later.
  On a trusted folder whose `trustedOnly` values no longer match the recorded hash, `init`
  prompts again, showing the changed values, or accepts them with `--trust` (epic A1 (b), #6339).
  Nothing else in the CLI grants trust (A1).
- **`start`'s order:** snapshot `launchEnv` before any env file is read; resolve the folder (D1);
  refuse a `.fsdev/` by name (FIX-3177); `resolveTrust`; `readKeys`; apply keys per `principals`
  (below); `kitSettings.read`; `buildUiFills` (FIX-3178); build the host with
  `createFlowState({ dataRoot: dataDir(workingRoot, app) })`; call the app's `start` hook with
  `launchEnv` and the settings; listen under the parent. A `trustedOnly` value comes from
  `kitSettings.read`, so an untrusted folder's never applies. FIX-3181 merges first; FIX-3178
  adds its `buildUiFills` call to the moved host.
- **`createAppCli({ principals: "single" | "multi" })`, default `"single"`, is this issue's.**
  Single: `start` applies `readKeys`'s result to `process.env` once, as today. Multi: `start`
  applies only the launch environment, `--dotenv` and the trusted folder's `.env`. Each model call
  gets its principal's keys through a resolver built from `readKeys({ workingRoot, principal,
  trust })`, plugged into `createModelResolver` as a per-call key source, never written to
  `process.env`. A request with no principal throws (ER-11). `readKeys` takes its process
  environment from `launchEnv`, so the folder values in `process.env` never outrank a user file.
- **The admin flow is mounted here** (FIX-3180 owns it): restart only; last-failure/`changed` per
  [FIX-3180 (c)](../FIX-3180/DECISIONS.md#decided-not-asked).
- **`init` writes the folder's `.gitignore` of `.env`** (ER-2, review N4), and is the only writer
  of a new `.flow-state/settings.json`. A `dataDir` call before `init` creates `data/` only.
- **This issue mounts no plugin command.** FIX-3173 owns `add`, `pack` and `share`, the one
  mount they go through (`createAppCli({ commands })`) and `createAppCli({ gitRepository })`
  (#6359; the epic's plugin-commands seam). This issue hosts `createAppCli`.
- **`createAppCli` takes no `config` and no `pages`**: settings are the kit's `config` (ER-8), and
  the app's pages are its `kit`'s and fsdev's `--app` resolution, as today.
- **`doctor`** reads `harnessReadiness`, the folder's trust, `readKeys`'s `refused`,
  and a settings file that doesn't validate; it exits non-zero on a problem, never on "untrusted"
  alone.
- **fsdev re-exports none of the host** and keeps its `--dotenv` flag; `dev --app` resolves the
  app as `dev-app.ts` does today.
- **`supervise.ts` is not extracted as a file** (ER-5); FIX-3169 deletes it. Its loop is what the
  one parent gains (review N2): `start` can't restart through `node --watch`, which only `--watch`
  uses, so the parent forks, restarts on exit 75, waits for `ready`, opens the browser once, and
  drains on SIGTERM.

## Implementer notes

- **Check FIX-2689** (workspace children don't inherit host secrets) against single-principal
  start-up, which applies keys to `process.env`; `harnessEnv`'s pass list is the guard to confirm.
- **Cold start stacks `readKeys` and a `bundleEntry` per fill on every exit-75 restart** (cursor's
  review); cache fills by content hash across restarts if it shows.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Keep the host in fsdev and have apps depend on fsdev | Epic D2: an installed app would ship fsdev's dependencies |
| `init` trusts by default, `--no-trust` to opt out | A1: trust only by confirmation |

## Analysis

2026-12-10 · watermark 2026-12-10 · run over the spec set. **Right approach.** Reuse: every piece
moves from fsdev or Teammates; nothing is new but `createAppCli`'s surface. Recorded: Shift
Manager is a third caller, so the closure's leg a must not be satisfied by fsdev alone.

## How it got here

- **Draft** — framed as one host and CLI moved into the kit; `start` resolves the folder,
  trust, keys and data root in that order; `init` is trust's one confirmation.
- **Round 1** — `principals: "single" | "multi"` with a per-call key resolver (Codex P1, review
  A1); `launchEnv` on the start hook (A5); the admin flow mounted (A4); the full start order (F2);
  D1 tests `settings.json` (F3); `config` and `pages` dropped (F7); `supervise`'s loop named (N2).
- **Amendment, 2026-12-12** — recorded what shipped: the plugin commands and their mount are
  FIX-3173's; the last failed start and `changed` are FIX-3180's; a multi-principal host has no
  `resolveEvaluationModel` (a debt line).
- **Amendment, 2026-12-12: the evaluator debt line, paid by FIX-3204.** No direction change.
  EM calls, each checked against ER-11 (a call's principal is the verified identity; none falls
  back): (1) the principal reaches the evaluation hook as a generator's call gets it, an optional
  third `ResolveModelCallOptions` argument on `resolveEvaluationModel` that the engine fills from
  the run's identity; the engine still never substitutes the default resolver, which would read
  the process's keys. Additive: a resolver that ignores the argument is unchanged.
  (2) `principalModelResolver` resolves it through the same per-principal resolver as a
  generator's call, throws with no principal, and has the hook only when the resolvers it builds
  do, as with `providerOf`. (3) `forceModelResolver` (`fsdev --model`) forwards the argument, so a
  forced model on a multi-principal host keeps the principal.
