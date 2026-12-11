# FIX-3175 · Decisions

[Spec](SPEC.md) · **Decisions**

No numbered decisions. The plan's shape is the closure rule's, and its goal is the epic's. What
follows are the calls that hold the plan's direction.

## The tree

```mermaid
flowchart TD
  I["FIX-3175 · closure"] --> P["the closure rule · one main commit · four parts"]
  I --> H["a fixture host"]
  H -.->|"rejected · waits on FIX-3169"| X1["Teammates as the host"]
  I --> R["FIX-3165's real resolver"]
  R -.->|"rejected · proves only an agreement"| X2["a hand-built scope array"]
```

The tree carries no decision cards: each edge is a rule the epic or the closure rule already set.

<a name="decided-not-asked"></a>
## Decided, not asked

- **A fixture host, not Teammates** (the epic's call). The closure never waits on FIX-3169.
- **FIX-3174 does not block this issue** (the owner, 2026-12-10): `agents` and `claude` are
  separate kits outside the epic ([decided](../../epics/FIX-3166/DECISIONS.md#decided-3174)), so
  this plan has no `.agents/` journey. Linear relations are the coordinator's.
- **FIX-3153 blocks this issue until it is closed as superseded**, when FIX-3173's spec merges
  ([decided](../../epics/FIX-3166/DECISIONS.md#decided-fix-3153)).
- **The CLI path runs FIX-3173's commands.** The FIX-3165 epic owns `createAppCli`, built in its
  child FIX-3181, which mounts FIX-3173's `add`, `pack` and `share`; FIX-3173 owns what they do
  ([the plugin-commands seam](../../epics/FIX-3166/DECISIONS.md#coordination-seams)).
  Legs a and b type them as the fixture host's `createAppCli` mounts them.
- **A local https git server, admitted by patching only the public-address check.** The shape
  checks (`https` or `ssh`, the remote after `--`, no helper, no leading `-`) run unpatched, so the
  security sweep and leg a test the same code.
- **The control is the commit before FIX-3171 merged**, not today's `main` at writing time, so it
  still means "no plugin is read" when the run happens.
- **Every finding becomes a child of FIX-3166 that blocks this issue**, filed through
  `issue-manager`; none is deferred to another epic.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Run the closure on Teammates 1.0 | Waits on FIX-3169, which is FIX-3151's |
| Assert on the walk's return value | A child's own output; the closure reads what the user sees |
| Skip the real resolver until FIX-3165's closure | The seam would be agreed but never run across both sides |

## Analysis

Run over the set, not per member: see the spec-set PR body.

## How it got here

- **Drafted (2026-12-10)** — in the epic's spec set (#6326). FIX-3174 left the blockers while it
  is open, by the EM. The missing owner of the CLI's plugin verbs was found while writing the
  CLI legs.
- **Amendment 1 (2026-12-10, epic amendment PR)** — the verbs have an owner: FIX-3173 owns the
  `add`, `pack` and `share` commands and FIX-3181's `createAppCli` mounts them (FIX-3165's call).
  `trustedOnly` cited as merged in #6328 at `296060a`. Cursor's security review 6287348746,
  item 4: the run called `resolveScopes` with no principal, so leg c proves on a
  multi-principal host that a second principal's user-scope worker is not loaded (FIX-3165 D8).
- **Amendment 1, review round 1 (#6329)** — wording only: `createAppCli`'s ownership, the
  marker's name, and a note that leg c does not use the plugin CLI.
- **Epic amendment 2 (2026-12-10)** — FIX-3174 left the epic: `agents` and `claude` are separate
  kits. The `.agents/` / `.claude/` team row is not run here, and the open note is gone.
- **Epic amendment 3 (2026-12-10)** — leg d: a plugin's misspelled or dead `hooks/` file is a
  report line, and a dead hook fill from code refuses startup. FIX-3185 is a blocker (the epic's
  set table) and joins item 3; the figure lists it ([the epic's call](../../epics/FIX-3166/DECISIONS.md#decided-hooks-reader)).

**Open: none.**
