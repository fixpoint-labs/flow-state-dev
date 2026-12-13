# FIX-3170 · Decisions

[Spec](SPEC.md) · **Decisions**

FIX-3169 (its D1 and the home-repository amendment), FIX-3165's ER-2 and D6 trust, and FIX-3151's
ER-1 and ER-5 are inputs here. Both calls below are EM calls under epic-em: two-way doors, no
approved rule moved.

## The tree

```mermaid
flowchart TD
  I["FIX-3170"] --> D1["D1 · the team is this repository's settings for the starter team"]
  D1 -.->|"waits · needs FIX-3172 and FIX-3207"| X1["workers of its own in .flow-state"]
  I --> D2["D2 · start and dev both open the root"]
  D2 -.->|"rejected · two folders per checkout"| X2["dev keeps packages/teammates"]
```

<a name="d1"></a>
## D1 · "The team this repository works with" is its settings for the starter team

| | |
|---|---|
| **Instead of** | A team of this repository's own workers under `.flow-state/workforce/` |
| **Because** | A folder's workers reach no app today: workforce reads one folder (`workforce({ directory })`), and Teammates hands its kits no folder scopes (`packages/teammates/host.mts`, no `folders` on `createFlowState`). FIX-3172 makes workforce read every scope; nothing makes Teammates pass them, which FIX-3162 needs too. That gap is now [FIX-3207](https://linear.app/fixpoint-labs/issue/FIX-3207), blocked by FIX-3172, blocking FIX-3162. Settings are what a folder says about its team today: the name, how a run is set up, what it must pass. Waiting would hold this issue on another epic's in-flight work for a promise no one has asked for (tenet 3) |
| **Locks in** | `.flow-state/settings.json` → `teammates` holds only facts about this repository: `name`, `setup`, `checks`. Never `model`, `models`, `harness` or `user`: the folder's value wins over the person's own file, so committing one overrides every developer |

![D1, what "the team this repository works with" means here. Chosen: this repository's settings for the starter team. Instead of: workers of its own under .flow-state. It comes down to what reaches the app today: settings do, a folder's workers need FIX-3172 and FIX-3207. The price: no workers made for this repository yet. Locks in: only name, setup and checks are committed. Flips if FIX-3207 lands before this is built](figures/d1-the-team.svg)

It comes down to what reaches the app today: a folder's workers reach none until FIX-3207.

**What would change my mind:** FIX-3207 lands first; then this issue commits a worker too.

<a name="d2"></a>
## D2 · Every way to start Teammates by hand in a checkout opens the repository root

| | |
|---|---|
| **Instead of** | `dev` keeping `packages/teammates/` as its folder, apart from `start`'s |
| **Because** | One checkout, one store, one trust record: a conversation started under `dev` is there under `start`. `pnpm teammates …` at the repository root opens it; inside a package folder pnpm runs that package's `package.json`, which has no `teammates` script. The issue's "the old ways of running it here point at it" |
| **Locks in** | The `dev` script runs `fsdev dev` with the root as its working directory; `fsdev.config.mts` keeps opening its own (goals pass scratch folders through it). A store `dev` made in `packages/teammates/.flow-state/` since FIX-3169 is not read or moved (BP-034); the guide says to delete it |

![D2, which folder dev opens in a checkout. Chosen: the repository root, as start does. Instead of: packages/teammates as its own folder. It comes down to one store per checkout against two that drift apart. The price: conversations dev kept since FIX-3169 stay behind. Locks in: dev runs from the root; fsdev.config.mts still opens its working directory. Flips if dev needs a team apart from start's](figures/d2-one-folder.svg)

It comes down to one store per checkout: two folders split a developer's conversations.

**What would change my mind:** someone needs `dev` on a store apart from `start`'s; `dev`
then takes a folder argument rather than a second default.

## Decided, not asked

EM calls, each a two-way door:

- **Trusting the root also trusts it for fsdev's keys** (decided by the EM, 2026-12-12). Only
  `createAppCli` apps take *this folder* from a `settings.json`, and Teammates is the only one;
  fsdev reads no kit settings and already keeps its data in `.flow-state/data/fsdev/`. The one
  shared effect is trust: `teammates init --trust` at the root records the root, and fsdev's
  key loader trusts by the same git root (`packages/fsdev/src/load-keys.ts`, `trustRoot`), so
  it then reads the root's `.env.local` and `.flow-state/.env` too. Kept, because trust is one
  record per folder by FIX-3165's design; the guide's *Run it* says so, and the goal check's leg `f` checks it. Would change: a lab
  that must not read a trusted root's `.env`.
- **A Settings save during `pnpm dev` may change the tracked `settings.json`** (decided by the
  EM, 2026-12-12). Untrusted, a folder write is refused (`packages/app/src/settings.ts`);
  trusted, *Settings* rewrites the committed file. Kept, because a save is a change to the
  team's settings: the developer commits it in a PR or reverts it, and a coding run starts from
  the commit, never the dirty file. Per-person values go to the user scope. Would change: saves
  meant for one developer keep landing in the folder file.
- **Goals keep scratch folders.** "Point at it" means the layout, not this checkout's store: a
  goal on the developer's checkout would write into their conversations. The check runs on a
  clone.
- **The committed files are what `init` writes**, plus three settings. `data/` is ignored by its
  own `data/.gitignore` (FIX-3165 ER-2) and the root's `**/.flow-state/data/**`, so `init` at
  the root changes nothing.
- **`checks`** are the gates that pass inside the 10-minute check timeout (`openTeammates`) on a
  fresh run checkout after `setup`: `pnpm typecheck` first, `pnpm lint` if it fits. The
  implementer measures and records the times; a gate that doesn't fit isn't committed.
- **`name` is `flow-state-dev`.**
- **A coding run can't change the committed `.flow-state/`**: harness-manager refuses it.
- **A linked worktree** (`.claude/worktrees/*`) carries the same files; trust is per path, so
  each needs its own `init`.
- **`a-plugin-tab-in-teammates`** moves onto the lab's `teammatesFolder`
  (`goals/teammates-lab/lab.mts:33`), and its `TEAMMATES_STORE` and `TEAMMATES_WORKDIR` reads
  are deleted, so the sweep's `fix-3170` rows clear.
- **FIX-3158's other files** were moved by FIX-3169; this issue doesn't edit or re-run them. Leg `d` is capped to `runs-from-its-folder` and the one goal edited here.

## Dependencies

- **FIX-3169 (#6378) merged**: the layout. No other blocker.
- **FIX-3199 depends on this** (FIX-3170 blocks it in Linear). Its spec (#6397) opens this
  checkout, or a fresh clone on a volume, named, with no step at start. This spec owns the
  committed files and their contents; FIX-3199's `{}` lock defers to [D1](#d1). That changes
  nothing for it: an untrusted clone leaves `setup` and `checks` unread, and the super app never
  grants trust. Its requirements (#6397 at `e0220c94`), none met by this spec PR alone:
  - **R1, committed at the root: delivered by this issue's implementation.** On `main` today
    the root has neither file. A volume clone gets them once it lands, with no step at start.
  - **R2, opens untrusted: met once the files land.** `start` needs only `settings.json` to
    exist (`resolveFolder`); nothing it needs is `trustedOnly`. Until then, `start <root>` refuses
    the folder.
  - **R3, no old-layout path at the root: holds today, and the implementation keeps it.**
    `git ls-files` at `32093a4` and the main checkout hold no `teammates.json`, `.teammates/`,
    `kits/*/kit.json` or `.fsdev/`; the goal check asserts it on the clone. Nothing is deleted; a
    developer's own untracked `.fsdev/` is refused by name (FIX-3165 ER-4).
  - **R1's cost**, a Settings save changing a tracked file: decided above.
- **FIX-3188** (`serve`) touches neither the root folder nor the goals here.
- A goal that opens a copy of this repository, such as the realtime closure's `j2-teammates`,
  now reads the committed `name`; `setup` and `checks` stay unread, untrusted.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Keep the package's `teammates` script | Run through the filter, it opens `~/Teammates` |
| Commit `harness` or `model` | The folder's value overrides every developer's own |
| A `.flow-state/workforce/` team now | Nothing reads it ([D1](#d1)) |

## Open

None.

## Settled

- **No POC for the premises.** `init` over committed files writes nothing
  (`packages/app/src/host/cli/cli.ts:234-239`); `start` with no folder opens the working
  directory when it holds `settings.json` (`folder.ts:55`). Read, not run; the goal check runs
  them.
- **The old-ways count** is executable: [`poc/old-ways/sweep.sh`](poc/old-ways/sweep.sh) at
  `32093a4`: 38 files, all classified (2 this issue's, 5 FIX-3199's, 23 release-docs', 8 the
  refusal itself). Its control plants an unclassified name in a scratch folder outside the
  tree and exits 1, run. It is kept through the implementation, as leg `e`, and deleted once
  FIX-3170 ships; the goal check's own folder takes nothing from it.

## Analysis

2026-12-12 · watermark 2026-12-12 · **Right approach, with one change.** Run by the author (no
sub-agent tool in this session). Reuse: the one *Adds* row composes the package's bin. The
change: the team's workers became FIX-3207, since nothing owned them.

## How it got here

- **Draft** — this repository commits the `.flow-state/` that `init` writes, with its team's
  settings; `pnpm teammates` and `dev` open the root (D2); its own workers wait on FIX-3207 (D1).
- **Cross-spec (EM)** — FIX-3199 depends on these files; its `{}` lock defers to D1. Its two
  questions (fsdev and trust, a Settings save) were decided by the EM on my recommendation and
  moved to *Decided, not asked*.
