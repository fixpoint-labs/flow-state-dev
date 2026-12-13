# FIX-3199 · Decisions

[Spec](SPEC.md) · **Decisions**

FIX-3169 (its D1 and `$HOME` amendment), FIX-3151 ER-1 and ER-5, and FIX-3165 ER-1, ER-2, ER-4
and ER-5 are inputs here. Two calls are this issue's. Every call below is a two-way door: each
is a default or an operator variable in a private app, undone by one commit. The committed
`.flow-state/` at this repository's root, its contents and how it is made, is
[FIX-3170](../FIX-3170/)'s (EM ownership call, 2026-12-12); FIX-3170 blocks this issue.

## The tree

```mermaid
flowchart TD
  I["FIX-3199"] --> D1["D1 · this repository is the folder · its .flow-state from FIX-3170"]
  D1 -.->|"rejected · the team works on an empty repository"| X1["a folder of its own, made by teammates init"]
  D1 -.->|"rejected · untracked files in every checkout"| X2["teammates init on the checkout at each start"]
  I --> D2["D2 · rename Railway on deploy day · one refusal line for anyone else"]
  D2 -.->|"rejected · a deployment we do not know of opens the wrong folder silently"| X3["the rename alone, no trace of them"]
  D2 -.->|"rejected · a shim the no-shims rule cuts"| X4["a refusal helper with its own test"]
```

<a name="d1"></a>
## D1 · The super app opens Teammates on this repository, on the `.flow-state/` folder FIX-3170 sets up

| | |
|---|---|
| **Instead of** | A folder of the super app's own (`~/Teammates`, or a path under the data volume) made by `teammates init`; or `teammates init` run on the checkout at each start |
| **Because** | The team the super app hosts works on this repository: Railway clones it for exactly that, and on `main` today `pnpm dev`'s Teammates already works in this checkout. FIX-3170 commits this repository's own `.flow-state/`, so `pnpm dev` and a fresh clone on a volume both hold `.flow-state/settings.json` with no step at start. `init` at each start writes untracked files into a contributor's checkout, and a folder of its own is an empty repository. FIX-3169 D1: inside a repository, the team works in that repository |
| **Locks in** | The super app's default folder is this checkout, named. It adds no file of its own and decides nothing about the folder's contents: those are [FIX-3170's](../FIX-3170/). What FIX-3199 needs from FIX-3170 is three requirements, below. A clone is untrusted until its operator runs `teammates init --trust`; the super app never grants trust |

**What FIX-3199 requires of FIX-3170's `.flow-state/`** (requirements, not its definition):

- **R1 · Committed at the repository root,** so a clone of `main` on a volume carries `.flow-state/settings.json` with no step at start.
- **R2 · Opens untrusted.** `teammates start <root>` starts on it with no trust granted: the `setup` and `checks` [FIX-3170's D1](../FIX-3170/DECISIONS.md#d1) commits are `trustedOnly`, so they go unread under the super app, and nothing it needs to start is `trustedOnly`.
- **R3 · No old-layout path at the root** (`teammates.json`, `.teammates/`, `kits/*/kit.json`, `.fsdev/`), which `teammates start` refuses.

![D1, which folder the super app opens Teammates on. Chosen: this repository, on the .flow-state folder FIX-3170 commits. Instead of: a folder of its own made by teammates init. It comes down to what the team works on: this repository against an empty one. The price: a setting saved in pnpm dev dirties a tracked file. Locks in: the super app opens this checkout, named; FIX-3170 owns its contents. Flips if the super app's team should not work on this repository](figures/d1-the-folder.svg)

It comes down to what the team works on: a folder of its own is an empty repository.

**What would change my mind:** the super app's Teammates should not work on this repository at all.

**Why it is reversible:** a default in a private app; naming another folder is one commit, and
no stored data depends on the path. The committed folder itself is FIX-3170's call.

<a name="d2"></a>
## D2 · Railway is renamed on deploy day, and one line in `run.mjs` refuses the old names for anyone else

| | |
|---|---|
| **Instead of** | The rename alone, with the done-when as written (neither name in `apps/super-app`); or a refusal with a helper and a test of its own |
| **Because** | Our Railway service is the one known deployment that sets them, so the rename on deploy day covers it (architect read, #6397). BP-034 says a dead config key is refused by name; the Teammates 1.0 no-shims rule says no back-compat gate. One line satisfies both: it reads no old value and maps nothing, it only names the key and stops Teammates. Without it, a deployment we don't know of opens this deployed tree, which has no `.git`, with no message (EM call) |
| **Locks in** | One line in `run.mjs`: either name set, Teammates is not started, stderr names the variable and `SUPER_APP_TEAMMATES_FOLDER`, the other apps start. It carries `// retired-name-refusal`. No new helper, no test that only pins the old names. The implementation PR's description and the README's Railway table carry the rename, done in the deploy that merges it |

![D2, how the two retired variables go. Chosen: rename Railway on deploy day, plus one refusal line in run.mjs. Instead of: the rename alone, with no trace of them. It comes down to a deployment we do not know of: told by name, against opening the wrong folder silently. The price: the two names appear once in apps/super-app. Locks in: one line, no helper, no test. Flips if no deployment but ours ever set them](figures/d2-old-variables.svg)

It comes down to a deployment we don't know of: without the line, it opens the wrong folder silently.

**What would change my mind:** certainty that no deployment but ours ever set either variable.

**Why it is reversible:** one line in `run.mjs`; removing it later changes no data.

## Decided, not asked

EM calls (two-way doors), each with why it is reversible:

- **Deploy step:** rename `TEAMMATES_WORKDIR` to `SUPER_APP_TEAMMATES_FOLDER` and delete
  `TEAMMATES_APP` on the Railway service in the same deploy that merges the implementation PR;
  the PR description says so. An operator step, redone in a minute.

- **The variable is `SUPER_APP_TEAMMATES_FOLDER`**, beside `SUPER_APP_TEAMMATES_REPO` and
  `_BRANCH`. Unset: this checkout. A private app's operator setting; renaming it is one commit.
- **The clone fills that folder when it is missing or empty**, with `ensureTeammatesWorkdir`'s
  rules unchanged; a non-empty folder that is not a checkout is still left alone. Kept code.
- **The super app never checks for `.flow-state/settings.json` itself**: `teammates start`
  refuses a folder without one, or on the old layout, and the super app logs that and keeps the
  other apps up (FIX-3165 ER-1: `.flow-state` is spelled only in core). Removing nothing later.
- **The super app never runs `teammates init --trust`.** Untrusted, the folder's `checks`,
  `setup` and `.env` are not applied, which is today's behaviour on `main`. Granting trust is
  the operator's own `init`. Not a security trade-off: it widens nothing.
- **No `HOME` override for Teammates.** On Railway, a key typed on Settings lives in the
  container's `~/.flow-state/` and does not survive a redeploy; Railway variables stay the keys.
  The README says so. A later issue can point `HOME` at the volume, as Docker does (FIX-3169).
- **The preview boot makes `{scratch}` a git repository, inits it, then starts on it (EM call)**
  (`git init {scratch}`, `teammates init {scratch}` without `--trust`, then `teammates start
  {scratch}`, chained in one `sh -c`), never on a checkout a running server uses. `git init`
  comes first because `start` refuses a folder outside a git repository, and `init` without
  `--trust` makes none. The folder stays untrusted. A boot command in a private app; one commit
  to change.
- **Server steps (EM call):** `tsx` runs `packages/teammates/cli/bin.ts`, composed with
  `recordingServer`. The outcome that must hold: under `pnpm dev`, `staleBuildInputs` for
  Teammates (its "Server code changed · Restart") tracks the supervised server process, the child that loads Teammates, with
  no app-kit change. `execArgv` alone does not give it: the restart parent runs the preload first
  and `record-server-inputs.mjs:35` deletes `SUPER_APP_SERVER_INPUTS` before the child is
  spawned. How (the parent records nothing, the child keeps the variable) is the implementer's;
  verify restart detection in `pnpm dev`. The page build steps are unchanged.
- **Implementer note:** refuse the retired variables before `ensureTeammatesWorkdir`, so a stale
  `TEAMMATES_WORKDIR` doesn't pay for a clone.
- **No lasting test of D2's line (EM call):** the refusal by name is a one-time migration aid;
  a test whose only job is to pin dead names is the debt D2 avoids. Shown once in the
  implementation PR.
- **An old volume checkout** without the settings file is refused by `teammates start` and named
  in the log; the README says to pull or delete it. No migration (BP-034).

## Considered and dropped

| Alternative | Why not |
|---|---|
| Keep `fsdev dev --app` and set only the working directory | FIX-3151 ER-1; and the issue asks for the `teammates` command |
| `teammates init` on the checkout at each start | Untracked `.flow-state/` files in every contributor's checkout |
| A super-app folder under `~/Teammates` or the volume | The team works on an empty repository, not this one |
| `teammates start` with no folder, from the repository root | The banner says "this folder", not "named"; the issue asks for a named folder |

## Open

None.

## Analysis

2026-12-12 · watermark 2026-12-12 · **Right approach.** Run by the author (no fresh analyst
dispatched in this worker). Reuse: every *Adds* row composes `teammates start` or replaces a
super-app variable; no app-kit change. Concerns: #6132 touches `run.mjs` and the README;
recorded in the debt's *Leaves*.

## Notes from review

- **Cursor, `41ff8cce` (DECISIONS server steps; SPEC Builds on row):** "`process.execArgv`
  forwards `--import` to the supervised child, but `record-server-inputs.mjs` deletes
  `SUPER_APP_SERVER_INPUTS` in whichever process runs the preload first. With `teammates start`,
  that's often the restart parent, not the process that actually loads Teammates' server, so
  `lifecycle.mjs` / "Server code changed · Restart" can miss real edits." Factual correction,
  fixed inline: both lines now state the outcome, not the mechanism.

## How it got here

- **Draft** — the super app onto `teammates start`, on one named folder: this repository by a
  committed settings file (D1), one variable for the volume, the old two refused by name (D2).
- **Amendment (EM ownership call)** — the committed `.flow-state/` is FIX-3170's, contents and
  creation; D1 keeps only which folder the super app opens, and states R1–R3 as requirements on
  FIX-3170, which now blocks this issue.
- **Architect read (EM call)** — D2 keeps the refusal at one line, with no helper and no test;
  Railway is renamed on deploy day; the user-docs line for `/release-docs` added to SPEC.
- **Implementation (EM call)** — the preview boot runs `git init` on its scratch folder before
  `teammates init`, since `start` refuses a folder outside a git repository; still untrusted.
