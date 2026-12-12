# FIX-3207 · Decisions

[Spec](SPEC.md) · **Decisions**

The gate (trust once, enable by tree hash, plugin code only bundled) is FIX-3166's ER-3 and ER-7,
and the walk's order rule ("the later scope wins a key") is FIX-3171's. This issue applies them
to Teammates. Both calls below are EM calls under epic-em: two-way doors, nothing published locked.

## The tree

```mermaid
flowchart TD
  I["FIX-3207"] --> D1["D1 · built-in team lowest · a folder's worker replaces a built-in one"]
  D1 -.->|"rejected · a second order rule"| X1["built-in workers can't be replaced"]
  I --> D2["D2 · Teammates wires its folders itself"]
  D2 -.->|"deferred to FIX-3211 · one caller"| X2["the app kit hands every app its folders"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · The built-in team is the lowest scope, so a trusted folder's worker replaces a built-in one

| | |
|---|---|
| **Instead of** | Keeping the built-in workers fixed: a folder's `coder` is refused, or skipped with a report line |
| **Because** | One rule for every key: the walk already says the later scope wins, the person's own file under the folder's. A built-in exception is a second rule in Teammates. A repository that needs its own coding brief gets it without forking the package (tenet 2). Trust is the guard: an untrusted folder replaces nothing |
| **Locks in** | Scope order: the package's team, then `~/.flow-state/`, then the folder's `.flow-state/`. A built-in worker's id is a name a folder can claim. Nothing published: the order is Teammates' start hook |

![D1: which wins when a trusted folder has a worker with a built-in's name. Chosen: the folder's, the built-in team is the lowest scope. Instead of: built-in workers can't be replaced. Decides it: one order rule for every key, the walk's. Price: a trusted repository can change what coder does. Locks in the scope order. Flips if a built-in must hold for safety, not just by default](figures/d1-built-in-lowest.svg)

It comes down to one order rule: the walk's, not a Teammates exception to it.

**What would change my mind:** a built-in worker whose brief something depends on for safety,
such as a reviewer the coding run's checks trust. None does today: `coder` runs under
harness-manager's checks whatever its brief says.

<a name="d2"></a>
## D2 · Teammates wires its folders in its own start hook; the app kit gains no API

| | |
|---|---|
| **Instead of** | `opened.folders` (and its plugin kits) on the app kit's opened folder, handed to every `createAppCli` app |
| **Because** | Every piece is already exported: `resolveScopes`, `readEnables`, `checkPlugin`, `pluginKits`, `kitSettings`, and `opened.trust`. Teammates is the only `createAppCli` app today. A public API shaped by one caller tends to fit only it, and adding it later costs one move |
| **Locks in** | About fifteen lines in Teammates' start hook that a second app would copy. [FIX-3211](https://linear.app/fixpoint-labs/issue/FIX-3211) folds them into the app kit when one does |

![D2: where an app's folder wiring lives. Chosen: in Teammates' start hook. Instead of: on the app kit's opened folder. Decides it: how many apps use it today, one. Price: a second app copies fifteen lines until FIX-3211. Locks in nothing published. Flips if the super app needs plugins in the same release](figures/d2-wire-in-teammates.svg)

It comes down to callers: one app does not shape a public API well.

**What would change my mind:** the super app (FIX-3199) needs folder workers or plugins in the
same release. Then FIX-3211 comes first, and Teammates calls it.

## Decided, not asked

- **Trust comes from `opened.trust`**, the record `start` read from the host's trust file, never a
  setting or a request (BP-031). A grant made while Teammates runs takes effect at the next
  start, as for `setup` and `checks`.
- **Plugin kits come from `pluginKits`**, the walk's own gate asked first, so no code is
  imported from a tree whose hash is not the enabled one. Each kit gets its value from
  `kitSettings(kit, { key: "plugins.<name>" })`, the key its settings page writes (FIX-3165 ER-10).
  They go in through `openTeammates`' `kits`, so their UI fills are built as FIX-3179's are.
- **Every worker on the roster is treated as a built-in one.** Who may hand work on
  (`delegates`), and who holds the reviewers' tool, are read from the installed roster, not from a
  second read of the package tree.
- **The built-in team's scope is FIX-3172's.** However FIX-3172 hands the package's `workforce/`
  over, this issue puts the person's and the folder's scopes after it. When a goal passes `tree`,
  that tree takes the built-in team's place.
- **The scopes come from `resolveScopes`** (ER-1): Teammates never joins `.flow-state` itself.
  Teammates is single-principal, so the user scope is `~/.flow-state/`.
- **`doctor` is unchanged.** The install report at every start lists a folder that is not
  trusted and a plugin that is not enabled, with the fix. Rewording `doctor`'s trust line is the app
  kit's, for every app at once.
- **A worker file in a folder carries no code.** FIX-3172's `code` slot refuses code outside the
  app's own folder, and the install fails, named. Code reaches Teammates bundled in a plugin.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Copy a folder's `workforce/` beside the package's and read the merged tree | The copy-and-merge FIX-3166 removes; it would also read an untrusted folder |
| Read only the folder's `.flow-state/` | Smaller goal: the user scope and every enabled plugin stay dead |
| `opened.folders` on the app kit now | [D2](#d2): one caller; FIX-3211 |
| Built-in workers can't be replaced | [D1](#d1): a second order rule |

## Dependencies

- **FIX-3172, unmerged** (spec merged; implementation on `fix/fix-3172`, no PR yet). This
  spec relies on two things from it, which its owner says are stable: the Workforce slot
  names and `folders.scopes` on `createFlowState`. The implementation PR is **stacked on
  FIX-3172's PR** and rebased when it merges.
- **FIX-3171, FIX-3173, FIX-3176, FIX-3179, FIX-3180:** merged. The walk, `add`, trust and
  enables, the plugin tabs, the plugin settings page.
- **Blocks FIX-3162** (the closure's "a worker added there shows up after a restart") and
  flips [FIX-3170 D1](../FIX-3170/DECISIONS.md#d1).

## Open

None.

## Settled

- **No POC.** Every premise is a merged export read in code: the walk's gate
  (`packages/engine/src/folder/fill.ts`), `pluginKits` asking that gate first
  (`packages/app/src/host/plugins/manifest.ts`), and `kitSettings`' `key` option
  (`packages/app/src/settings.ts`). `goals/plugins/pack-and-add/` runs the same wiring on a
  fixture app. The goal check runs it on Teammates.
- **No counted facts**, so no checker.

## Analysis

2026-12-12 · watermark 2026-12-12 · **Right approach.** Run by the author (no sub-agent tool
in this session). Reuse: the one *Adds* row is composed from five app-kit exports; the
alternative that extends the app kit is deferred, with FIX-3211 filed. Necessity: build as
scoped; nothing in user space reaches Teammates' kits, since its host is the package's.

## How it got here

- **Draft** — Teammates hands Workforce the person's and the folder's `.flow-state/` after its
  built-in team (D1), and installs the plugins the walk's gate passes, from the app kit's own
  readers (D2). Stacked on FIX-3172.
