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
## D1 · `start` with no folder opens the current directory if it holds `.flow-state/`, else the app's default folder

| | |
|---|---|
| **Instead of** | Always the current directory |
| **Because** | An installed app (`npx @flow-state-dev/teammates start`) is run from any shell; opening wherever that is would create a stray folder or ask to trust one nobody meant. A repository with `.flow-state/` is opened in place |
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
  Nothing else in the CLI grants trust (A1).
- **`start`'s order:** resolve the folder (D1), `resolveTrust`, `readKeys` with every installed
  kit's `processEnvOnly` and apply the result to `process.env` once, build the host with
  `dataRoot: dataDir(workingRoot, app)` (FIX-3177's `RuntimeConfig.dataRoot`), then listen under
  the parent. A `hostCommand` value comes from `kitSettings.read`, so an untrusted folder's never
  runs.
- **`doctor`** reads `harnessReadiness`, the folder's trust, any refused env name with its file,
  and a settings file that doesn't validate; it exits non-zero on a problem, never on "untrusted"
  alone.
- **fsdev re-exports none of the host** and keeps its `--dotenv` flag; `dev --app` resolves the
  app as `dev-app.ts` does today.
- **`supervise.ts` is not extracted** (ER-5); FIX-3169 deletes it.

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
