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
  child FIX-3181; every app's has FIX-3173's `add`, `pack` and `share` built in, and FIX-3173 owns
  what they do ([the plugin-commands seam](../../epics/FIX-3166/DECISIONS.md#coordination-seams)).
  Legs a, b and d and the *Shares* journey type them on the fixture host.
- **A local https git server, reached through its CA, with nothing in `add` patched.** A git
  remote has no public-address check (ER-7). The shape checks (`https` or `ssh`, the remote after
  `--`, no helper, no leading `-`) run unpatched, so the security sweep and leg a test the same code.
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
- **Amendment 2 (2026-12-12, this PR), to build on current `main`.** Each line changes what the
  run asserts or how it gets there; the goal, the four parts and the debt are unchanged.
  - **Leg d's required case** (Gitar on #6344, [deferred to here](https://github.com/fixpoint-labs/flow-state-dev/pull/6344#discussion_r4881113350)).
    `d:required`: a plugin `hooks/` file its `plugin.json` marks `required`, for a point no
    installed flow declares, stops startup naming the file, point and slot, as ER-5 decides and
    `installKits` does on `main` (#6349 at `92ae0a9`, #6352 at `745aaad`). Its control removes
    `required` and must start.
  - **FIX-3173 is built** (#6353, #6359, #6377, #6379, #6390; its goal passes at `9c737af`).
    `add`, `pack` and `share` are built into every app's `createAppCli`, so nothing is mounted.
    Its goal calls the exported functions; the closure repeats its legs through the commands, as
    its spec asks. The cloned-repo journey checks `init`'s first commit under `gitRepository`.
    The "public-address check" this spec patched does not exist for git remotes (ER-7), so
    nothing is patched. `add` on `main` refuses an archive URL; the *Shares* journey still types
    one, and its refusal is a finding unless the owner accepts file-only `add`.
  - **FIX-3172's call** (the EM, 2026-12-12, in its build): an app's own `workforce/` folder
    stays where it is, and the shared walk reads only the top-level folders a slot reaches. The
    fixture keeps its workers there, and an unreached top-level folder of the app's own is not a
    missing report line. A plugin root keeps D3, so `a:report` is unchanged.
  - **FIX-3169's home rule** (#6378 at `34a9a64`): no app writes `.flow-state/` into a
    repository whose top is `$HOME` or above. Every fixture repository sits beside the run's
    `$HOME`, never above it.
  - **Direction approved by the EM under Jake's delegation (2026-12-12): no one-way door.** Each
    line above changes what the closure asserts, not a public API, stored shape, sign-in or security
    trade-off. Whether `add` takes an archive URL is left to the owner and is not decided here.

**Open:** whether `add` takes an archive URL (ER-7 says it does; `main` refuses one). The owner
decides; until then the *Shares* journey's refusal is a finding, not a pass. It does not block the
build.
