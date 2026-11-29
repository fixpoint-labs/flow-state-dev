# FIX-2997 · Decisions

[Spec](SPEC.md) · **Decisions**

Two calls shape this issue. Both were made under the epic's engineering posture and are recorded
so the implementer and the sibling issues don't reopen them.

## The tree

```mermaid
flowchart TD
  I["FIX-2997"] --> D1["D1 · under contained the host commits · every harness"]
  D1 -.->|"rejected · Claude Code can't commit either"| X1["Codex declares no contained"]
  D1 -.->|"rejected · the shared clone's hooks run later"| X2["the git dir joins the writable set"]
  I --> D2["D2 · a run only narrows its place"]
  D2 -.->|"rejected · every board-run Codex turn widens"| X3["any full widens"]
  D2 -.->|"rejected · a fourth word, against ER-1"| X4["a level named for own options"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Under `contained`, the host commits a run's changes, for every harness; Codex declares `contained`

**Plain terms.** A contained run may write only inside its folder. A commit writes into git's
own directory, and on every host that directory is outside the folder: the host makes each
checkout a worktree of a shared clone, or of a listed repository (`workspace/src/local-host.ts`).
So no contained run can commit, whichever harness it is.

| | |
|---|---|
| **Instead of** | **(a)** Codex does not declare `contained`, the option the epic's seam named. **(b)** Each mapping adds the git directory to what the run may write |
| **Because** | (a) fixes nothing for Claude Code: its containment sandbox writes only the root (`claudeCodeContainmentSandbox`, `filesystem.allowWrite: [root]`). It also leaves Shift Manager's Codex with no way to say its own setting through `access`. (b) does not work for Codex: FIX-2504 reproduced that adding the clone as a writable root still leaves `.git` read-only. Where it works, a run could write the shared clone's hooks and config, which git runs later outside the place |
| **Locks in** | A contained task's history is the host's commits: one per turn that changed files, git's own ignore rules, the task named in the message. The harness manager makes them before it reads the run's commits. Every git command of that commit runs with `land.ts`'s `programsOff` overrides (hooks, clean and smudge filters, fsmonitor, merge drivers and signing programs all off; a git too old for them refused), not hooks off alone, because a run elsewhere on the host may have written the shared clone's config. It pins `--git-dir` to the git dir recorded when the place was provisioned, and refuses to commit when the worktree's `.git` file no longer points there. A contained run's lead says the host commits. A session turn outside the manager leaves its changes in the worktree for its user, as today |

![D1: the host commits, for every harness, chosen, beside the run commits and Codex declares no contained. Decides it: the git dir is outside the place. Price: the run's own commit messages. Flips if each vendor lets a run write its git dir without the shared clone's hooks and config](figures/d1-host-commits.svg)

It comes down to where git's directory is: outside the place, so only the host can commit.

**What would change my mind:** each vendor offering a writable git directory for the worktree
alone, without the shared clone's hooks and config. Then runs commit themselves.

**What being wrong costs: low.** The commits are coarser than the run would have made. Nothing
is lost, and the task settles.

<a name="d2"></a>
## D2 · A run only narrows its place; only the place's host names `full`

**Plain terms.** The epic's D2 says unset keeps each harness's options and `full` widens Codex to
`danger-full-access`. FIX-2900's harness manager answers `full` on every turn that isn't
read-only (#5803, `manager.ts`). Read literally, every board-run Codex turn would widen.

| | |
|---|---|
| **Instead of** | **(a)** Any `full` widens, wherever it comes from. **(b)** A fourth level meaning "the harness's own options" |
| **Because** | (a) widens Codex on every host that runs the harness manager, which ER-8 forbids. (b) is a second word for a state the vocabulary already has: nothing set. The place is the ceiling (ER-2); a harness value and a turn can only ask for less |
| **Locks in** | A harness is fed one level or nothing; nothing is its own options. One core helper takes the place's level and every narrower ask and returns the narrowest (`read-only` < `contained` < `full`), and every runner that feeds a harness goes through it. The manager's `full` answer means "narrow nothing", and FIX-2900's glossary entry *Harness access* is edited in this PR to say so |

![D2: a run only narrows its place, chosen, beside any full widens. Decides it: the manager says full on every turn. Price: a harness reads one level or nothing. Flips if a host needs a run wider than its place](figures/d2-only-narrows.svg)

It comes down to the manager's answer on every turn: as a widening it would reach every Codex run.

**What would change my mind:** a host that needs one turn wider than its place. ER-2 forbids it,
and nothing asks for it.

**What being wrong costs: low.** One extra case in each mapping.

## Decided, not asked

- **The declaration is one list.** FIX-2900's `enforcesReadOnly: boolean` becomes
  `enforcesAccess: readonly HarnessAccess[]`, with no alias (BP-034; pre-1.0, minor changeset).
  The three shipped harnesses list all three levels. A host checks `includes(level)`; FIX-2929 and
  FIX-2878 part 4 read the list.
- **Where the level lives.** On the host's place: the request that provisions it, else the host's
  own default, recorded with the place; a record without it reads as unset (BP-030). On the bash
  capability's workspace options for bash. Never on run input (BP-031), and not on the
  projection's `Place`, which runs nothing.
- **The convergence point** is the narrowing helper. Writers: the harness manager, the harness
  session flow, Kitchen Sink's three modes, the coding lab, and a harness value's own level.
- **The mappings:**

| | unset | `read-only` | `contained` | `full` |
|---|---|---|---|---|
| Claude Code | its options | FIX-2900's | containment sandbox on the root, `failIfUnavailable`, no relocation tools; a wider `allowWrite` is dropped | no sandbox |
| Codex | its options (`workspace-write`) | FIX-2900's | `workspace-write`, never asks; `additionalDirectories` dropped | `danger-full-access`, never asks |
| Cursor | its options (sandbox off) | FIX-2900's | not held: no run (its file tool writes /tmp under the sandbox) | sandbox off |
| just-bash | as today | read-only overlay | read-write only at the folder | as today |
| local bash | as today | not held | not held (its guard is "not a security boundary") | as today |
| moat, Vercel, Upstash | as today | held only where the implementer finds a read-only mount | held: the host's disk outside the mount is out of reach | as today |

- **A level not held is no run**, never a fallback. The manager settles the task with a note naming
  the level and the harness, as FIX-2900 does for read-only. A bash call returns the refusal.
- **App changes.** Kitchen Sink's place is `full`; its Cursor override goes (it equals the default).
  Shift Manager, Teammates and the claude-code-style lab name `contained` on their Codex value.
  The coding lab's Claude Code is `contained`. FIX-2504 closes with this issue.
- **Host processes are not under the place's level.** A process the host starts for a worktree
  (FIX-2251) runs with the host's trust, from a command the app declared.

## Analysis

**2026-11-28 · watermark: epic merge #5893 · run inline by the spec-set author** (no sub-agent
tool in this session). **Verdict: right approach, two changes.** Reuse: every Adds row names its
piece; the helper is the one new item ([Builds on / Adds](SPEC.md#whats-already-here-and-the-debt)).
Other frameworks: Codex's and Claude Code's own sandboxes already split "where you write" from
"what you read", as `contained` does. Other shapes: Codex not declaring `contained` (D1, rejected).
New since the epic: #5803's manager answers `full` per turn, **folded** as D2 and an epic
amendment. Major concern: no contained run commits on any harness, **folded** as D1. Should it
exist: yes, it is the epic's substance.

## How it got here

- **Drafted (Nov 28)** in the epic's spec set. The Codex seam settled as D1; the `full` conflict
  with #5803 found and settled as D2.
- **Built (Nov 29)**: the goal check's leg `cu` found Cursor's file tool writes under /tmp with its
  sandbox on and `{"disableTmpWrite":true}` laid, twice; the probe had tried the file tool only under
  $HOME. Cursor's SDK offers no hook before an edit to refuse one. Cursor holds `read-only` and
  `full` only: a contained place gets no Cursor run, under the rule that a level not held is no run.
- **Reviewed (Nov 29)**: review found the file-tool check before a write can't hold, since the
  sandboxed shell can swap a folder for a link between the check and the write. A contained Claude
  Code run has no file tool that writes, and writes through its shell (on Jake's card). The host's
  commit runs no filter from any scope and never looks inside a submodule. A probe showed a
  repointed submodule's clean filter ran during `git add`.

**Open: the Claude Code file-tool card (recommended: shell only).**
