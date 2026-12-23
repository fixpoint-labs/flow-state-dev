# FIX-3207 · Decisions

[Spec](SPEC.md) · **Decisions**

The gate (trust once, enable by tree hash, plugin code only bundled) is FIX-3166's ER-3 and ER-7,
and the walk's order rule ("the later scope wins a key") is FIX-3171's. This issue applies them
to Teammates. Both calls below are EM calls under epic-em: D1 by the EM on Gitar's security
finding on #6410, D2 by the author. Nothing published is locked.

## The tree

```mermaid
flowchart TD
  I["FIX-3207"] --> D1["D1 · built-in names and the host's privileges are reserved · refused at start"]
  D1 -.->|"rejected · a trusted folder inherits a privilege by name"| X1["the later folder wins a built-in's name"]
  D1 -.->|"rejected · a silent skip"| X3["the built-in wins and the folder's file is skipped"]
  I --> D2["D2 · Teammates wires its folders itself"]
  D2 -.->|"deferred to FIX-3211 · one caller"| X2["the app kit hands every app its folders"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Built-in worker names, and the privileges the host gives, are reserved

An EM call, on Gitar's security finding on #6410.

| | |
|---|---|
| **Instead of** | The later folder wins a built-in's name, as the walk wins any other key: the first draft's call |
| **Because** | FIX-3172's rule for a worker id in two scopes is that the later scope replaces the earlier (user first, folder last), with the winner's skills and packages from its own root (`packages/workforce/test/workforce-files.test.ts`, #6411); one id twice in one scope is refused, naming both files (FIX-3171's keyed-slot rule). The built-in team is filled from code, and without a check a user or folder file could still claim one of its keys. The host gives privileges by worker: the reviewers' tool, which changes who is trusted as a GitHub reviewer, and Plugin Manager's tools, which write code that runs with the operator's rights. With the later folder winning, a trusted repository that ships `chief-of-staff/WORKER.md` takes over a built-in by name and inherits what the host gives it (Gitar). Privileges stay where the package put them. Who a worker hands work to (`delegates`) is not one of them: it is the worker's own list, read from its own file in any scope, so a worker under a new name declares its own A refusal by name (BP-034) says why; a silent skip would hide it |
| **Locks in** | At start, a user- or folder-scope file that gives a key the built-in team gives (a worker, or the team's `TEAM.md`) fails the install, naming the file and the built-in. So does a user or folder worker that declares `mixins.githubReviewers`, or Plugin Manager's mixin or flow, naming the file and the privilege. The reviewers' tool is read from the built-in team alone. A user, folder or enabled plugin's worker may declare `delegates:`, and the host lists it beside the built-in team's. A repository that wants its own coding brief adds a worker under a new name |

`delegates` was reserved in this decision's first draft, behind an explicit operator grant.
FIX-3347 dropped that: a plugin or folder worker that hands work to its own specialists is the
ordinary case, and the start check refused it with no way to grant it. Approving a plugin's
outside delegates when it is added is FIX-3347's, and the owner deferred it until release, when
plugins come from people other than the operator.

![D1: what happens when a user or folder worker claims a built-in's name or privilege. Chosen: reserved, refused at start, naming the file. Instead of: the later folder wins. Decides it: whether a trusted repository inherits chief-of-staff's reviewers' tool by name. Price: a repository can't rewrite a built-in's brief in place. Locks in the built-in names and the host's privileges. Flips if a folder worker needs a privilege, through an explicit grant](figures/d1-reserved-names.svg)

It comes down to privileges by name: with the later folder winning, a file name is a grant.

**What would change my mind:** a real need for a folder worker to edit reviewers or plugins.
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
- **The built-in team is a code fill, not a scope** (EM call, with the plugins EM: [cross-spec
  note on #6411](https://github.com/fixpoint-labs/flow-state-dev/pull/6411#issuecomment-7662243941)).
  Teammates contributes it to `workforce.slots.workers` and `teams` in code. Handed as a second
  folder-kind scope it would share the repository's root key (`folder:`), so each would see the
  other's org and team skills; FIX-3172 now refuses two scopes with one root key. This issue
  carries the `host.mts` move, confirmed by the plugins EM. When a goal
  passes `tree`, that tree is the code fill.
- **The check is one read of the person's and the folder's scopes**, the `folders` handed to
  Workforce, which leaves out the built-in team by construction. The reserved set is the code
  fill's worker ids and team keys. Any reserved key in that read is a claimant and is refused,
  naming its file and the built-in. Any worker in that read that declares
  `mixins.githubReviewers` is refused, naming its file and the privilege (`delegates` was
  reserved here too until the [D1 amendment](#d1)). That read is the
  only walk of those scopes before Workforce's own at install. Every writer of a worker passes
  through it: the user scope, the folder scope, an enabled plugin's worker files.
- **No claimant is shadowed**, since a built-in never competes in that read. When the user and
  the folder both claim a reserved name, the folder's wins the read and is refused; the user's
  is refused at the next start. FIX-3171's refusal of a key filled by both code and a file
  stands behind it.
- **Chief of Staff can hand a folder's worker work**: its `delegates: all` reaches every worker
  on the roster. Only the reviewers' tool is reserved; the right to delegate was too, until the
  [D1 amendment](#d1).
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
| The built-in team as a plugin under `.flow-state/plugins/` | Our own team would need an enable and trust like a stranger's (the plugins EM) |
| A third scope kind for an app's own team | Changes FIX-3171's public types; an owner call (the plugins EM) |
| The built-in wins, and the folder's file is skipped with a report line | A silent skip: the person sees their worker missing and no reason at start. [D1](#d1) |

## Dependencies

- **FIX-3172, unmerged**: implementation in draft [#6411](https://github.com/fixpoint-labs/flow-state-dev/pull/6411) (`fix/fix-3172`), which refuses two
  scopes that share a root key, so the built-in team is a code fill
  ([cross-spec note](https://github.com/fixpoint-labs/flow-state-dev/pull/6411#issuecomment-7662243941)).
  This issue carries the `host.mts` move to the code fill (the plugins EM). The implementation PR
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
- **Review round 2 (EM calls, with the architect and the plugins EM)** — the built-in team is a
  code fill, not a scope, since two folder-kind scopes share one root key. A file on a built-in's
  key is then FIX-3171's refusal, and the privilege check reads the person's and the folder's
  scopes once. No new field from #6411.
- **Amendment after merge (FIX-3347, #6711)** — `delegates` is no longer reserved: user,
  folder and plugin workers may declare their own. The plugin-add approval of outside
  delegates is FIX-3347's, deferred until release. Names and the other privileges stay
  refused.
