# FIX-3207 · Decisions

[Spec](SPEC.md) · **Decisions**

The gate (trust once, enable by tree hash, plugin code only bundled) is FIX-3166's ER-3 and ER-7,
and the walk's order rule ("the later scope wins a key") is FIX-3171's. This issue applies them
to Teammates. Both calls below are EM calls under epic-em: D1 by the EM on Gitar's security
finding on #6410, D2 by the author. Nothing published is locked.

## The tree

```mermaid
flowchart TD
  I["FIX-3207"] --> D1["D1 · built-in names and the two privileges are reserved · refused at start"]
  D1 -.->|"rejected · a trusted folder inherits a privilege by name"| X1["the later folder wins a built-in's name"]
  D1 -.->|"rejected · a silent skip"| X3["the built-in wins and the folder's file is skipped"]
  I --> D2["D2 · Teammates wires its folders itself"]
  D2 -.->|"deferred to FIX-3211 · one caller"| X2["the app kit hands every app its folders"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Built-in worker names, and the two privileges the host gives by name, are reserved

An EM call, on Gitar's security finding on #6410.

| | |
|---|---|
| **Instead of** | The later folder wins a built-in's name, as the walk wins any other key: the first draft's call |
| **Because** | FIX-3172's rule for a worker id in two scopes is that the later scope replaces the earlier (user first, folder last), with the winner's skills and packages from its own root (`packages/workforce/test/workforce-files.test.ts`, #6411); one id twice in one scope is refused, naming both files (FIX-3171's keyed-slot rule). With the built-in team as the lowest scope, that rule alone lets a user or folder worker replace a built-in. The host gives two privileges by worker: who may hand work on (`delegates`) and who holds the reviewers' tool, which changes who is trusted as a GitHub reviewer. Today one built-in holds both: `teammates.chief-of-staff` (`delegates: all`, `capabilities.githubReviewers`); `coder`, `researcher` and `writer` hold neither. With the later folder winning, a trusted repository that ships `chief-of-staff/WORKER.md` inherits both by name (Gitar). Privileges stay where the package put them. A refusal by name (BP-034) says why; a silent skip would hide it |
| **Locks in** | At start, a user- or folder-scope file that gives a key the built-in team gives (a worker, or the team's `TEAM.md`) fails the install, naming the file and the built-in. So does a user or folder worker that declares `delegates` or `capabilities.githubReviewers`, naming the file and the privilege. Both privileges are read from the built-in team alone. A repository that wants its own coding brief adds a worker under a new name |

![D1: what happens when a user or folder worker claims a built-in's name or privilege. Chosen: reserved, refused at start, naming the file. Instead of: the later folder wins. Decides it: whether a trusted repository inherits chief-of-staff's delegation and reviewers' tool by name. Price: a repository can't rewrite a built-in's brief in place. Locks in the built-in names and the two privileges. Flips if a folder worker needs a privilege, through an explicit grant](figures/d1-reserved-names.svg)

It comes down to privileges by name: with the later folder winning, a file name is a grant.

**What would change my mind:** a real need for a folder worker to delegate or edit reviewers.
Then that is an explicit grant the operator gives, never a name or a frontmatter line.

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
- **The reservation's convergence point is one check in Teammates' start hook, before Workforce
  installs anything, over two reads.** The first is the built-in-only read #6411's `host.mts`
  already makes: its worker ids and team keys are the reserved set, and it gives the two
  privileges. The second is one merged read of the full `folders` (built-in team, then user,
  then folder): the only walk of the user and folder scopes before Workforce's own at install.
  No per-scope reads, no second copy of the gate's answers.
- **What it refuses.** A reserved worker or team key whose winning origin in the merged roster's
  `origins` is not the built-in team's origin (`<built-in origin marker: pending from #6411>`);
  and any worker whose origin is not the built-in team's that declares `delegates` or
  `capabilities.githubReviewers`. Each refusal names the file and the built-in or the privilege.
- **No claimant is shadowed.** Scopes load built-in first, then user, then folder, and the later
  scope wins a key. So a user or folder worker that claims a reserved key always beats the
  built-in, its winning origin is non-built-in, and it is refused. When the user and the folder
  both claim it, the folder's wins and is refused; once that file goes, the user's wins at the
  next start and is refused too. Two claims in one scope are FIX-3171's refusal, naming both
  files. A non-built-in worker cannot lose a reserved key to the built-in.
- **Fail closed.** If the merged roster has no `origins` entry for a worker or team, Teammates
  refuses to start and names the missing field. There is no per-scope fallback.
- **Every writer of a worker passes through it**: the user scope, the folder scope, and an
  enabled plugin's worker files.
- **Chief of Staff can hand a folder's worker work**: its `delegates: all` reaches every worker
  on the roster. Only the right to delegate, and the reviewers' tool, are reserved.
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
| The later folder wins a built-in's name (the first draft's D1) | A trusted repository inherits a built-in's privileges by name: `chief-of-staff/WORKER.md` would get `delegates: all` and the reviewers' tool (Gitar, #6410). [D1](#d1) |
| The built-in wins, and the folder's file is skipped with a report line | A silent skip: the person sees their worker missing and no reason at start. [D1](#d1) |

## Dependencies

- **FIX-3172, unmerged**: spec merged; implementation in draft [#6411](https://github.com/fixpoint-labs/flow-state-dev/pull/6411) (`fix/fix-3172`). This
  spec relies on what its owner calls stable, the Workforce slot names and `folders.scopes` on
  `createFlowState`, and on one addition: the side field
  `WorkforceRoster.origins = { workers: Record<id, { scope, plugin? }>, teams: Record<id, { scope, plugin? }> }`
  on what `readWorkforceRoster` and `assembleRoster` return. **Accepted by #6411's owner; lands
  in its next push.** The built-in team's origin marker, which never equals an opened folder's,
  is pending from #6411. Until both land, the check fails closed (above). The implementation PR
  is **stacked on #6411**, with `fix/fix-3172` merged up into it as it moves.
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
  built-in team, a later folder winning a built-in's name, and installs the plugins the walk's
  gate passes, from the app kit's own readers (D2). Stacked on FIX-3172.
- **Review round 1 (EM call)** — D1 reversed: built-in names and the two privileges are
  reserved, because Gitar showed that a later folder winning a name hands it
  `chief-of-staff`'s delegation and reviewers' tool. Goal leg `e` and the `no-reserve` control
  added.
- **Review round 2 (EM call, the architect's shape)** — the reservation check is one merged
  read keyed by `origins`, a side field #6411 adds, in place of one read per scope. It fails
  closed if the field is missing.
