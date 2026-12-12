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
| **Because** | One checkout, one store, one trust record: a conversation started under `dev` is there under `start`. `pnpm` runs a root script from the root, so `pnpm teammates …` opens it from any subfolder. The issue's "the old ways of running it here point at it" |
| **Locks in** | The `dev` script runs `fsdev dev` with the root as its working directory; `fsdev.config.mts` keeps opening its own (goals pass scratch folders through it). A store `dev` made in `packages/teammates/.flow-state/` since FIX-3169 is not read or moved (BP-034); the guide says to delete it |

![D2, which folder dev opens in a checkout. Chosen: the repository root, as start does. Instead of: packages/teammates as its own folder. It comes down to one store per checkout against two that drift apart. The price: conversations dev kept since FIX-3169 stay behind. Locks in: dev runs from the root; fsdev.config.mts still opens its working directory. Flips if dev needs a team apart from start's](figures/d2-one-folder.svg)

It comes down to one store per checkout: two folders split a developer's conversations.

**What would change my mind:** someone needs `dev` on a store apart from `start`'s; `dev`
then takes a folder argument rather than a second default.

## Decided, not asked

- **Goals keep scratch folders.** "Point at it" means the `.flow-state/` layout, not this
  checkout's own store: a goal that opened the developer's checkout would write into their
  conversations. The goal check runs on a clone.
- **The committed files are what `init` writes**, plus the three settings: `settings.json` and a
  `.gitignore` of `.env`. `data/` is ignored by its own `data/.gitignore` (FIX-3165 ER-2) and
  by the root `.gitignore`'s `**/.flow-state/data/**`, so `init` at the root changes nothing.
- **`checks`** are this repository's gates that pass inside the 10-minute check timeout
  (`openTeammates`' `timeoutMs`) on a fresh run checkout after `setup`; `pnpm typecheck` first,
  `pnpm lint` if it fits. The implementer measures and records the times in the PR; a gate that
  doesn't fit isn't committed.
- **`name` is `flow-state-dev`.**
- **A coding run can't change the committed `.flow-state/`.** harness-manager refuses a run that
  changes it, so the settings change only in a person's PR.
- **A linked worktree** (`.claude/worktrees/*`) carries the same files; trust is per path, so
  each needs its own `init`. Nothing is added for it.
- **`a-plugin-tab-in-teammates`** moves off its goal-only `TEAMMATES_STORE` and
  `TEAMMATES_WORKDIR` onto the lab's `teammatesFolder`, or renames them; the implementer picks.
- **FIX-3158's other files** were moved by FIX-3169; this issue runs them (leg `d`), it doesn't
  edit them again.

## Dependencies

- **FIX-3169 (#6378) merged**: the layout. No other blocker.
- **FIX-3199 depends on this** (FIX-3170 blocks it in Linear). Its spec (#6397) opens this
  checkout, or a fresh clone on a volume, named (`teammates start <folder>`), with no step at
  start. This spec owns the committed files, their contents and how they are made. Its D1 locked
  `{}` with no `trustedOnly` values; that lock defers to [D1](#d1) here. The difference changes
  nothing for FIX-3199: an untrusted clone leaves `setup` and `checks` unread, so it opens and
  runs as with `{}`, and the super app never grants trust.
  FIX-3199's three requirements (#6397 at `e0220c94`), each met:
  - **R1, committed at the root: met.** Both files are tracked at the root of `main`, so a
    volume clone has them with no step at start.
  - **R2, opens untrusted: met.** `start` needs only `.flow-state/settings.json` to exist
    (`resolveFolder`, and `start`'s own check); nothing it needs is `trustedOnly`. `name` is
    read untrusted; `setup` and `checks` are `trustedOnly`, so they stay unread under the super
    app, which never runs `init --trust`.
  - **R3, no old-layout path at the root: met.** `git ls-files` at `32093a4` holds no
    `teammates.json`, `.teammates/`, `kits/*/kit.json` or `.fsdev/`, and neither does the main
    checkout. Nothing is deleted. A developer's own untracked `.fsdev/` at the root would be
    refused by name by `start` (FIX-3165 ER-4); the guide says to delete it.
  - **R1's cost**, a Settings save during `pnpm dev` changing a tracked file: [Open 2](#open)
    below, with the recommendation.
- **FIX-3188** (`serve`) touches neither the root folder nor the goals here.
- A goal that opens a copy of this repository as its folder, such as the realtime closure's
  `j2-teammates` (`cwd: (repo) => repo`), now reads the committed `name`; `setup` and `checks`
  stay unread there, since nothing trusted the copy.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Keep the package's `teammates` script | Run through the filter, it opens `~/Teammates` |
| Commit `harness` or `model` | The folder's value overrides every developer's own |
| A `.flow-state/workforce/` team now | Nothing reads it ([D1](#d1)) |

<a name="open"></a>
## Open, for the EM

Both are engineering questions with two-way answers, raised by FIX-3199's dependency. Neither
moves the goal; each gets its answer before implementation starts.

1. **Does a root `.flow-state/` change anything for fsdev or the labs run from the root?** Why
   it matters: `pnpm dev` (the super app), `pnpm fsdev`, Kitchen Sink and Claude Code Style all
   start from this checkout. What I read: only `createAppCli` apps take *this folder* from a
   `settings.json`, and Teammates is the only one; fsdev reads no kit settings and keeps its
   data in `.flow-state/data/fsdev/` already. The one shared thing is trust: `teammates init
   --trust` at the root records the root as trusted, and fsdev's key loader trusts by the same
   git root (`packages/fsdev/src/load-keys.ts`, `trustRoot`), so it then also reads the root's
   `.env.local` and `.flow-state/.env`. **My recommendation:** accept that, and say it in the
   guide; trust is one record per folder by FIX-3165's design. **Would change my mind:** a lab
   that must not read a trusted root's `.env`. The goal check adds a leg: from the root,
   `pnpm fsdev` and the super app start the same before and after the files land.
2. **A Settings save during `pnpm dev` rewrites a tracked file. What then?** Why it matters: in
   a trusted checkout, *Settings* writes the folder's `settings.json` (`kitSettings.write`,
   folder scope), so the developer's tree shows a diff; untrusted, a folder write is refused
   (`packages/app/src/settings.ts`). **My recommendation:** keep it. The file is the team's
   committed settings and a save is a change to them: the developer commits it in a PR or
   reverts it, and a coding run starts from the commit, never the dirty file. Per-person values
   belong in the user scope, which *Settings* also writes. **Would change my mind:** saves
   meant for one developer keep landing in the folder file; then *Settings* defaults to the
   user scope in a checkout that commits its folder.

## Settled

- **No POC built for the premises.** `init` over committed files writes nothing (it writes
  `settings.json` only when missing, and `.env` only when the `.gitignore` lacks it,
  `packages/app/src/host/cli/cli.ts:234-239`); `start` with no folder opens the working
  directory when it holds `settings.json` (`resolveFolder`, `folder.ts:55`). Read, not run;
  the goal check runs them.
- **The old-ways count** is executable: [`poc/old-ways/sweep.sh`](poc/old-ways/sweep.sh) at
  `32093a4`: 38 files, every one classified (2 this issue's, 5 FIX-3199's, 23 release-docs',
  8 the refusal itself). Its control plants an unclassified name and exits 1, run.

## Analysis

2026-12-12 · watermark 2026-12-12 · **Right approach, with one change.** Run by the author (no
sub-agent tool in this session). Reuse: the one *Adds* row composes the package's bin. The
change: the team's workers were split out as FIX-3207, since nothing owned them.

## How it got here

- **Draft** — this repository commits the `.flow-state/` that `init` writes, with its team's
  settings; `pnpm teammates` and `dev` open the root (D2); its own workers wait on FIX-3207 (D1).
- **Cross-spec (EM)** — FIX-3199 depends on these files: a checkout or a fresh clone opens
  named with no step first, and its `{}` lock defers to D1 here; two questions for the EM
  recorded under *Open*.
