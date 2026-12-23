# FIX-3312 · Decisions

[Spec](SPEC.md) · **Decisions**

The issue is one decision. The epic asked for it in the six-part shape, so the card carries it.

```mermaid
flowchart TD
  I["FIX-3312"] --> D1["D1 · move Projects to their own package"]
  D1 -.->|"breaks Shift Manager's one team and the lab's main mode, now"| X1["remove them"]
  D1 -.->|"the closure fails"| X2["leave them in Workforce"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Move Projects to `@flow-state-dev/projects`, rather than remove them now

**Plain terms.** Once workstreams are gone, Projects are about 3,800 lines in Workforce. Teammates,
the app we run, doesn't use them. Two things do: Shift Manager's one team (devteam), which is built
on projects and is going away, and the Claude Code style lab, whose Projects mode is half of it.
We can move Projects to a package of their own, or delete them, and those two with them.

**The trade-off.** Moving keeps both working and takes Projects out of Workforce, at the price of
re-pointing the 22 Workforce files that import Projects, and their callers, and keeping a package
for apps on their way out. The move writes almost nothing new: one module moves down, two values
are passed in, and the parts that run Workforce's machinery stay in Workforce. Removing
deletes 3,800 lines, but it ends Shift Manager's devteam team, so in effect Shift Manager, inside
a child of this epic, and the lab's Projects mode. Leaving them is not on the table: the epic's
closure checks this decision is carried out.

| | |
|---|---|
| **Instead of** | Removing Projects, with Shift Manager's devteam team and the lab's Projects mode |
| **Because** | Removal is right once Shift Manager goes, and that removal isn't filed. Moving costs the same size of change, breaks nothing, and leaves removal as one package to delete when its callers go |
| **Locks in** | A package name, and that Projects never import Workforce. Shift Manager and the lab import from it. ~~`projectSourceTools` stays in Workforce~~: it moves to Projects ([amendment](#amendment-2026-12-21)) |

![D1 trade-off: move Projects to their own package, chosen, beside remove them now; decided by what breaks today; the price is a package kept for apps on their way out](figures/d1-move.svg)

It comes down to what breaks today: removal ends Shift Manager's one team.

**My recommendation.** Move them. It does what the epic needs, Workforce without Projects, and
turns the later removal into one delete.

**What would change my mind.** You want Shift Manager and the lab's Projects mode gone now. Then
removal is smaller than the move, and this issue grows to include Shift Manager's removal. That
removal isn't filed because nobody has decided it, and this epic doesn't; filing it is that call.

**What being wrong costs.** Moved wrongly: a package we keep building and releasing until its
callers go, then delete. Removed wrongly: Shift Manager and a lab mode rebuilt from history.

### Who owns a project

| Question | Answer |
|---|---|
| **Who owns the value?** | Unchanged: a project's owner, private or shared with the org |
| **Where is it persisted?** | Unchanged: the same collections and keys; only the code that declares them moves |
| **Who can change it?** | Unchanged |
| **Which apps read it?** | Shift Manager's devteam host, the Claude Code style lab, `goals/projects` |
| **What happens to values that exist today?** | Kept as they are: the storage patterns don't move, so nothing is abandoned |

<a name="amendment-2026-12-21"></a>
## Amendment · 2026-12-21 · Jake's calls after the move

Made by the product owner in session, after D1's move was up for review. They change what the
move carries, not that it moves.

- **D2 · Cut the project coordinator.** It goes from Projects (`projectCoordinatorTools`,
  `projectSetupView`, `linkedProjectOf`), from Workforce (the installation's `projectCoordinator`,
  the session's `projectId` link) and from Shift Manager (the project's Stream tab, devteam's
  `project-coordinator` worker). A worker in any conversation works in a project through
  `setWorkProject`, so a project write now names its project. `projectCoordinator` is refused by
  name; a session that held the old link is abandoned (BP-034).
- **D3 · Drop a project's `screenshots`.** The record field, `setScreenshots` and the coder kit's
  `project: true` path go. A stored row that still carries the field is refused by name. The coder
  kit's own `screenshots` option stays. Screenshots as a plugin is FIX-3344.
- **D4 · Move the run tools into Projects behind a lookup port.** `runProjectOf`,
  `projectWorkspace` and its mixin, `projectMcpTools` and its mixin, `projectChecks` and
  `projectSourceMixin`/`projectSourceTools` move to `@flow-state-dev/projects`. Each takes a
  `RunProjectLookup`, the one place "which project is this run in" is answered. Projects declare
  it; Workforce supplies `runProjectLookup` and keeps `setWorkProject` and the run's project record.
  Projects still never import Workforce.

## Decided, not asked

- **No alias.** Workforce's `export * from "./projects"` goes, and callers import the package
  (BP-034).
- **The seams follow the teardown plan**, and the ones it didn't name the same way: Workforce
  passes in what Projects used to import. `declared-collection` goes where both can read it.
- ~~**The project coordinator splits on its imports.**~~ Superseded by the
  [amendment](#amendment-2026-12-21): the coordinator is cut.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Leave Projects in Workforce | The epic's closure fails it, and Workforce keeps 3,800 lines it has no use for |
| Remove only what no caller uses | Shift Manager and the lab touch every part: membership, files, MCP, repositories |

## Analysis

**2026-12-20 · verdict: right approach, with the recommendation changed.** Run inline by the epic
agent over the set. The issue leaned to removal (the owner: "look at removing Projects"). Reading
the callers changed it: Teammates uses only `projectSourceTools`, which isn't Projects, and Shift
Manager's one team is built on projects, so removal is Shift Manager's removal.

## Notes from review

Recorded for the implementer, not folded into the design.

- **cursor[bot], #6685:** "FIX-3312 (~3.8k lines) in the same closure gate as PR review | Move is
  the right call vs removal (PO sign-off in body); deferring extraction to after closure would
  narrow FIX-3316 if Goal 4 allows "Workforce clean" without Projects package yet | Soft —
  product call."

## How it got here

- **2026-12-20** — drafted in the epic's spec set from the teardown plan's last section.
- **2026-12-21** — amended with Jake's D2–D4, on a follow-up PR stacked on the move.
