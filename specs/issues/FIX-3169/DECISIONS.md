# FIX-3169 · Decisions

[Spec](SPEC.md) · **Decisions**

The app kit's contract (FIX-3165, FIX-3176, FIX-3181), FIX-3151 D1, D7 and D8, and the
agreements on the Linear issue are inputs here. One call is this issue's.

## The tree

```mermaid
flowchart TD
  I["FIX-3169"] --> D1["D1 · init makes the folder a git repository if it isn't one"]
  D1 -.->|"rejected · a second working folder nobody can find"| X1["a hidden workspace under data/teammates"]
  D1 --> D1H["in the repository that holds $HOME: refused (amended)"]
```

<a name="d1"></a>
## D1 · The folder you `init` becomes a git repository if it isn't one

| | |
|---|---|
| **Instead of** | Today's fallback, moved: a workspace Teammates keeps under `.flow-state/data/teammates/workspace` |
| **Because** | Coding runs cut worktrees from a repository, and harness-manager refuses anything else (`packages/harness-manager/src/guards.ts:55-60`). The issue says Teammates works in the folder it was started in; a hidden workspace leaves `~/Teammates` holding only settings. `init` is where the person confirms, and FIX-3181 makes it the only writer of a new `settings.json`, so the prompt names the folder and says it becomes a repository |
| **Locks in** | `~/Teammates` and a server's `/data/app` are repositories whose first commit holds `.flow-state/settings.json` and its `.gitignore` (FIX-3165 ER-2). `init` runs `git init` only when no repository holds the folder; inside one, the team works in that repository (a monorepo package works in the monorepo), **except** when it is the repository that holds `$HOME` (its top is `$HOME` or above it, or it has the same common git dir as `$HOME`): then the app kit's `init` and `start` refuse, before any write,, name that repository, and say to run `git init` in the folder itself, writing neither `.flow-state/` nor `.gitignore` (amended, [below](#d1-home)) |

![D1, where the team works when the folder isn't a repository: init makes the folder one, chosen, beside a hidden workspace under data. Decides it: where the team's work is. Price: a folder you init gains a .git](figures/d1-working-folder.svg)

It comes down to where the work is: a hidden workspace keeps it where nobody looks.

**What would change my mind:** people running `init` in folders they don't want under git.

<a name="d1-home"></a>
### Amended: the repository that holds `$HOME` is refused

A home directory that is itself a git repository (dotfiles kept under git) holds every folder
below it. Without this rule, `teammates init ~/Teammates` there would find that repository, and
the team would quietly commit its work into the person's dotfiles.

| Option | Decided |
|---|---|
| (a) Always work in the enclosing repository | Rejected: the dotfiles case above |
| (b) Refuse any folder that isn't its own repository's top | Rejected: a package in a monorepo is the case D1 keeps |
| **(c) Refuse only when the enclosing repository's top is `$HOME` or above it** | **Chosen by the product owner** |

The repository is refused when its top is `$HOME` or above it, or by identity: when it has the
same common git dir as `$HOME` (`repositoryIdentity`). Identity catches a `.git` file pointing at
the home repository and a linked worktree of it, whose tops are their own folders but whose commits
land in the dotfiles. A separate repository below `$HOME` (a monorepo) is allowed, and so is a
submodule of the home repository: its git dir is its own, under `.git/modules/`, and a commit in
it changes none of the home repository's tracked files.

The check runs in the app kit's `init` and `start` before anything is written: the refusal names
the repository and says `git init <folder>`, and neither command writes `.flow-state/`,
`.gitignore` or `.flow-state/data/`. It is the kit's default on the `gitRepository: true` path
(FIX-3165 owns it; no per-app option), one helper beside `repositoryTop`, and it compares real
paths, so a symlinked home doesn't get past it. Teammates' start hook calls the same helper for
hosts that open the folder without `start`.
`init`'s own `git init` (FIX-3173) is unchanged: it still runs only when no repository holds the
folder.

**What would change my mind:** someone who deliberately keeps team work in a home-directory
repository; `git init` in the folder is then the one-line way out.

<a name="out-of-scope"></a>
## Out of scope, pending the product owner

**What `serve` becomes** — `fsdev serve` as the private app server, or `teammates serve`'s front
door (`server/gateway.ts`) as today. Neither answer is designed around. `serve` changes only where
it reads the folder, the settings and the opt-ins, and it fronts the app kit's `start` on
loopback instead of Teammates' supervisor.

## Decided, not asked

- **The `teammates` kit's `config`** is this issue's; whichever of FIX-3169 and FIX-3179 merges
  first declares the kit (FIX-3165 seam). Fields: today's, less `workdir` and `port`.
  `trustedOnly`: `user`, `harness`, `setup`, `checks` (FIX-3176). The working root is where
  `teammates` starts, never a value a folder sets.
- **A typed key is saved to the person's own key scope**: `~/.flow-state/.env` on a
  single-principal install, that principal's own scope on a multi-principal one, never the host
  OS user's shared file (FIX-3165 D7: the person's file outranks the folder's; ER-11). The write
  is FIX-3180's key action. FIX-3151 ER-5 is reworded in this PR to match.
- **A command setting saved on the Settings screen is held until `init`**, as any other change
  to it is. Whether the operator's save may re-record trust is FIX-3180's question.
- **The old layout is refused by name; no dual-read, no migration** (BP-034; FIX-3151's
  amendment). Teammates passes `teammates.json`, `.teammates` and `kits/*/kit.json` (#6284's draft; FIX-3166
  assigns this refusal here) through `createAppCli({ oldLayout })` (FIX-3177, #6369).
  A bare `kits/` is ordinary in a repository.
- **Every `TEAMMATES_*` variable comes from `launchEnv`.** A trusted folder's `.env` reaches
  `process.env` at start, outside the trust fingerprint, so `TEAMMATES_CHECKS` there would run an
  unconfirmed command. `serve`'s opt-ins and hash come from it too; #6322's `startedWith` goes,
  and the folder-file refusal test stays. `TEAMMATES_WORKDIR`, `_APP` and `_PORT` go.
- **Docker sets `HOME=/data/home`**, so trust and the operator's key scope survive a new
  container. The entrypoint runs `init --trust` only when it makes the folder; `install.sh` too.
- **`serve` and `hash-password`** go through `createAppCli({ commands })`, the one command mount
  the plugin commands use too. If it hasn't merged, a few lines of argv switch in `cli/bin.ts`
  route them until FIX-3173 deletes it. `doctor`'s git and GitHub lines become `readiness` rows.

## Dependencies

- **FIX-3180 (#6358, open) blocks all of FIX-3169.** On `main`, `admin-ops.ts` writes the
  layout this refuses, so Settings moves in the same change. #6358 carries `saveSettings`, writing the app's own kit key; `createAppCli({ defaultPort })`,
  `--port` still winning; the keys route and view, with no UI, so Teammates' keys UI on them is
  this issue's; and of FIX-3151's condition (c), the last-failure record, read and clear
  (`packages/app/src/host/server/last-failure.ts`, the same `last-failure.json`) and the `changed`
  flag over the admin flow's own folder fingerprint. FIX-3169 removes `recover.ts`'
  `readLastFailure`, `clearLastFailure` and `folderFingerprint` for these.
- **(c)'s rollback, restoring the last good settings after a failed restart, is FIX-3191's**
  (blocked by FIX-3180). Related, not a blocker: `recordGoodStart` and
  `recoverFromFailedStart` stay until it lands, the latter only restoring the last good settings.
  It stops writing `last-failure.json`: the kit's `start` (`recordFailure`, #6358) is the one
  writer, and a failure it doesn't see is recorded by calling `recordFailure`, never the file.
- **FIX-3177 (#6369) carries `createAppCli({ oldLayout })`**: `/`-separated paths where a `*`
  segment matches one entry. If #6369 drops the matcher before it merges, it still belongs in
  #6369 (FIX-3177 owns `oldLayoutProblem`); FIX-3169 only passes `kits/*/kit.json`. `.fsdev/` is
  always in the list, checked by `init`, `start` and `doctor`. `init` doesn't run the refusal today
  (`packages/app/src/host/cli/cli.ts:101-121`), so that is new work there. No `.fsdev` spelling
  changes here.
- **FIX-3173's second PR, #6359 (`fix/fix-3173-cli-mount`, open)**, carries
  `createAppCli({ commands })` and `createAppCli({ gitRepository })`, and the spec edits that move
  both to FIX-3173. D1 is `gitRepository: true`: `init` runs `git init` when no repository holds
  the working root, and says so. Teammates adds no `init` code; with #6359 merged, no switch.
- **FIX-3173 (#6353).** Builds on `resolveTrust`, `grantTrust`, `trustedOnly` as on `main` at
  `8128b0e`; a changed signature or fingerprint is followed here. **FIX-3170:** the second to touch the goals rebases.

## Implementer notes

- `docker-entrypoint.sh` and the Dockerfile test `.flow-state/settings.json`, not
  `TEAMMATES_APP` or `teammates.json`.
- An old volume prints the refusal in the logs and stops, not a silent restart loop.
- A volume owned by another uid needs git's `safe.directory`.
- With `HOME=/data/home`, an unsandboxed coding run can write `trust.json` and the key file: D8's
  residual, FIX-3183.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Ship before FIX-3180, keeping `teammates-admin` | It writes the refused layout |
| `git init` at first `start` | `init` is where the person confirms |
| A `teammates migrate` command | BP-034 |
| The starter team as a plugin | It ships with the package |

## Analysis

2026-12-11 · watermark 2026-12-10 · **Right approach, with changes.** Run by the author (no
sub-agent tool). Reuse: every *Adds* row extends `app-cli` or composes `kit`. Prior art: direnv
and VS Code trust by path (FIX-3176 D1). Concerns: (c)'s owners and the Settings-trust hold,
resolved in round 1.

## How it got here

- **Draft** — Teammates onto the app kit; the working root becomes the repository (D1).
- **Round 1 (EM)** — FIX-3180 blocks the whole issue; (c) split between FIX-3180 and FIX-3191;
  the key scope decided from FIX-3165 D7 and ER-11, with ER-5 reworded; the Settings-trust
  question moved to FIX-3180; D1's `git init` moved to `init`.
- **Amendment (EM)** — owners cited (#6358, #6359, both open); `recover.ts` split between this
  and FIX-3191; Teammates' keys UI added to scope.

**Open in this spec: none.** Out of scope, pending the product owner: [what `serve` becomes](#out-of-scope).
