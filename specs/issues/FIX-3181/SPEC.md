# FIX-3181 · App kit: one app host and one CLI — init, start, doctor, open — and `fsdev dev --app` runs on it

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **builds a new app on FSD** | Copies Teammates' `server/` (`init`, `doctor`, `supervise`, `open`) | Calls `createAppCli({ app, kit, defaultFolder })` and gets `init`, `start`, `doctor` and `open`, plus the admin flow its Settings screen uses |
| **runs `init` in a cloned repository** | n/a | Is asked once whether to trust the folder; without a terminal, trust needs `--trust`, else the folder stays untrusted and `init` says so |
| **types `teammates start` in some other directory** | Starts in `~/Teammates` only if it was the folder | Gets this folder if it holds `.flow-state/settings.json`, else the app's own (`~/Teammates`); the banner names which |
| **saves a setting that needs a restart** | Teammates' own `supervise.ts` restarts on exit 75 | The kit's one restart parent does, for every app |
| **serves several users from one host** | n/a | Sets `principals: "multi"`: each model call uses its own principal's key, and no principal's key is written into the shared process |
| **maintains fsdev** | Apps import the host from the dev terminal; Shift Manager wraps `executeDevCommand` | fsdev's `dev --app` calls the kit's host; fsdev re-exports none of it |

## The goal, and how we'll know it's met

**Any app on the kit gets the same `init`, `start`, `doctor` and `open` from one host and one
restart parent, and fsdev, Teammates and Shift Manager all run on that host.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Maintains fsdev: one of each, in the kit; fsdev calls it" and "builds the next app on FSD: starts from `@flow-state-dev/app`" ([epic people table](../../epics/FIX-3165/SPEC.md#five-teams-before-and-after)) |
| **Smaller, and rejected** | "Move Teammates' CLI into a package." Leaves fsdev's host and Teammates' `supervise.ts` as two restart parents |
| **Bigger, and not this issue's** | Teammates swapping onto it and deleting its copy (FIX-3169); the folder APIs (FIX-3176) |
| **Not done if** | A test app passes only because it imports `@flow-state-dev/teammates` · on a multi-principal host one principal's key reaches another's model call · `fsdev dev --app` still runs fsdev's own host · `init` writes trust with no confirmation · Shift Manager still calls `executeDevCommand` from fsdev |

```mermaid
flowchart LR
  N["a new test app · createAppCli only"] --> I["init --trust in a temp dir"]
  I --> S["start · real server"]
  S -->|"settings, data dir, exit 75 restarts"| P["PASS"]
  F["fsdev dev --app the same app"] -->|"one host, same answers"| P
  U["init with no terminal and no --trust"] -->|"folder untrusted · found .env unread"| P
  C["control · init records trust unasked"] -.->|"must FAIL"| U
```

The check reads the running server and disk, not the CLI's return.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-new-app-starts-from-the-kit/` · no model · run by the implementer at completion · verdict in the implementation PR. The closure's leg a builds on it |
| **Signal** | The app answers on its port with its settings from `.flow-state/settings.json` and its store under `data/<app>/`; a child exit 75 restarts it; `doctor` lists `harnessReadiness` and the folder's trust; `fsdev dev --app` serves the same app through the same host; `init` with no terminal and no `--trust` leaves the folder untrusted |
| **Input** | A new app in a temp package with one kit. Shift Manager's CLI must start through the same host |
| **Anti-game** | The app imports nothing from `@flow-state-dev/teammates` or `@flow-state-dev/fsdev` |
| **Control that must fail** | `GOAL_CONTROL=init-trusts-unasked` must FAIL on "`init` with no terminal and no `--trust` leaves the folder untrusted" |

## What changes

```mermaid
flowchart LR
  subgraph today["Today"]
    D["fsdev · dev.ts, dev-app.ts, dev-watch.ts"]
    T["Teammates · init, doctor, open, supervise"]
    M["Shift Manager · wraps executeDevCommand"]
  end
  subgraph after["After · @flow-state-dev/app/host"]
    H["one app host"]
    R["one restart parent · exit 75 · watch under --watch"]
    C["createAppCli · init, start, doctor, open"]
  end
  D --> H
  D --> R
  T --> C
  M --> H
```

Three copies of the host layer become one, and fsdev, Teammates and Shift Manager call it.

**What an app's CLI becomes:**

```diff
- // packages/my-app/cli/bin.ts: a copy of Teammates' server/
+ import { createAppCli } from "@flow-state-dev/app/host";
+ createAppCli({
+   app: "my-app", kit: myAppKit, defaultFolder: "~/MyApp", principals: "single",
+   start: ({ launchEnv, settings }) => myAppHost({ allowHttp: launchEnv.MY_APP_ALLOW_HTTP === "1", settings }),
+ }).run(process.argv);
```

**Docs:** the epic's story page (FIX-3176's changeset) covers `init` and `start`; this issue adds
`doctor` and `open` to it, and fsdev's README notes `dev --app` runs the app kit's host.

## What stays as it is

- `fsdev dev`'s flags and the DevTool on its own port (the epic's *stays*).
- Restart is exit code 75 (FIX-3151 D7); no live reload (ER-5).
- `TEAMMATES_*` overrides and Teammates' own commands until FIX-3169 swaps them.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `executeDevCommand` and the host in `fsdev/src/commands/dev.ts`, `dev-app.ts`, `dev-vite.ts` | **Moved** into `./host`; fsdev's `dev` command calls it (fsdev depends on app, epic D2) |
| `dev-watch.ts`'s parent (fixed ports, `node --watch`, boot-id reload) | **Moved and extended** with `supervise.ts`'s loop: fork, restart on exit 75, the `ready` message, open the browser once, drain on SIGTERM ([D2](DECISIONS.md#d2)) |
| Teammates `server/init.ts`, `doctor.ts`, `open.ts` | **Extracted** into `createAppCli`; Teammates deletes its copies in FIX-3169 |
| Teammates `server/supervise.ts` | **Its loop moves into `dev-watch`'s parent**, not a second parent; the file is deleted in FIX-3169 (ER-5) |
| FIX-3151 D7's `teammates-admin` flow | **Mounted** as the app kit's admin flow (FIX-3180 owns it, with its last failed start and `changed` flag); this issue owns its restart (exit 75) |
| `harnessReadiness` (`harness-manager/src/readiness.ts`) | **Reused** by `doctor` |
| Shift Manager `cli/bin.ts` | **Moves** onto `./host` |
| Epic ER-5, [A1](../../epics/FIX-3165/DECISIONS.md#decided-trust) | **Kept**: `init` is trust's one confirmation |
| Whatever else runs an app's server | **One host today** (fsdev's); Teammates' `start.ts` already calls it. Searched `createServer`, `listen(`, `executeDevCommand` across `packages/` |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| `createAppCli`, with `principals` and a `start` hook that receives `launchEnv` | Teammates `cli/index.ts`; #6322's launch snapshot | Extracted from it, app-neutral; `launchEnv` is FIX-3176 D2's |
| A per-request key source for `createModelResolver` (multi-principal) | `createModelResolver`'s `env` option, which covers intent overrides only; gateway keys read `process.env` (`core/src/models/createModelResolver.ts`) | Extended: one key source, read per call. *Removed by FIX-3212: keys are per app* |
| The trust prompt in `init` | `grantTrust` (FIX-3176) | Calls it, after confirmation |
| `defaultFolder` | Teammates' `~/Teammates` constant | [D1](DECISIONS.md#d1) |

| The debt | |
|---|---|
| **Removes** | fsdev's host as fsdev's; Shift Manager's wrapper; through FIX-3169, Teammates' four copies and `supervise.ts` |
| **Adds** | A multi-principal host's per-call resolver (`host/cli/principal-models.ts`) has no `resolveEvaluationModel`, so an evaluator given a model string refuses there; the engine never substitutes the default resolver. Paid by [FIX-3212](https://linear.app/fixpoint-labs/issue/FIX-3212), into which FIX-3204 folded: the resolver is gone, as keys are per app |
| **Leaves** | The DevTool's own server (the epic's *stays*) |

**Net: down.** Two restart parents and three host entry points become one each.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one host and one CLI, with
fsdev, Teammates and Shift Manager on it. If wrong: the next app copies Teammates' `server/` again.

**[The debt](#whats-already-here-and-the-debt), net down.** If wrong: fsdev keeps a second host.

1. **[D1](DECISIONS.md#d1) · `start` with no folder opens this folder if it has `.flow-state/`, else the app's own.** If wrong: a stray `start` opens the wrong folder.
2. **[D2](DECISIONS.md#d2) · The parent restarts on exit 75 always, on file changes only under `--watch`.** If wrong: an install restarts mid-run on every pull.

**Open: none.** D1 is the one to weigh.

Feature · `app` + `fsdev` + `shift-manager` · large · epic FIX-3165
