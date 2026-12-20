# FIX-3312 · Projects leave Workforce for a package of their own

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **maintains Workforce** | Carries about 3,800 lines of Projects, once workstreams go: membership, files, MCP servers and credentials, repositories, the project workspace, the project coordinator, which project a session works in | Carries none of it. Workforce depends on `@flow-state-dev/projects`; Projects never import Workforce ([D1](DECISIONS.md#d1)) |
| **runs Shift Manager's devteam host or the Claude Code style lab** | Works in projects | The same, importing Projects from their package |
| **runs Teammates** | Reads the folder it works in with `projectSourceTools`, which lives with Projects though Teammates has none | The same tools, kept in Workforce beside the workspace they read, not in Projects |
| **later removes Shift Manager or the lab** | Would unpick Projects from 56 Workforce files | Deletes one package, if nothing else uses it |

## The goal, and how we'll know it's met

**Projects no longer live in Workforce, and every app that works in a project works as it did.**

| Is it the right goal? | |
|---|---|
| **The real need** | Once workstreams leave, Projects have no reason to stay in Workforce (epic D1, Goal 4) |
| **Smaller, and rejected** | "Decide, and file the move for later." The epic's closure fails while the decision isn't carried out |
| **Bigger, and not this issue's** | Removing Shift Manager, or the lab's Projects mode. Projects in Teammates |
| **Not done if** | Projects' package imports Workforce · Workforce re-exports Projects' names under their old path (BP-034) · Shift Manager's devteam host, the lab or `goals/projects` fail · Teammates loses its source tools |

**No new goal check fits:** a move. What proves it, on the implementation PR:

| How we verify | |
|---|---|
| **Signal** | `packages/workforce/src/projects/` is gone; `@flow-state-dev/projects` has no Workforce import (a dependency check in its lint); `goals/projects`, `goals/claude-code-style-lab` and Shift Manager's goals pass unchanged; Teammates' source-tool tests pass |
| **Control that must fail** | The dependency check on today's `main`, where Projects import `conversation-board`, `delegates`, `workers` and `declared-collection` |
| **Anti-game** | A goal edited to stop asserting is not a pass |

## What changes

```mermaid
flowchart LR
  subgraph Today["today"]
    W1["workforce · projects inside · importing Workforce back"]
  end
  subgraph After["after"]
    P["projects package · core · engine · workspace · tools"] --> W2["workforce · runs a project's work · passes in the ledger and keys"]
  end
```

The arrow turns around: Workforce uses Projects, never the reverse.

The teardown plan named four seams: `declared-collection` moves to core or the new package;
`run-project` stays in Workforce, calling Projects; `project-workspace` takes the conversation
ledger as an argument; `work-project` takes the session keys from Workforce. Today's `main` has
more: Projects' files import about fifteen Workforce modules (delegates, worker keys and
installation, `shared-resource`, `written-by`), some of which go with FIX-3310. Each one left is
turned around the same way. `projectSourceTools` stays in Workforce.

**Docs:** the Projects pages name the new package, at release. Projects' changeset says the move;
the glossary's `Project` and `Project coordinator` entries change only their package.

## What stays as it is

- **Everything Projects do.** Membership, files, MCP, repositories, the workspace, the coordinator.
- **Workstreams' removal**, FIX-3310's, which this follows.
- **Shift Manager and the lab**, apart from their imports.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Projects in `packages/workforce/src/projects/` (FIX-1793 and after) | **Moves**, whole |
| Projects' imports of Workforce modules | **Turns around**, every one |
| The teardown plan's last section (Linear, 2026-12-16) | **Carries out** its move |
| `projectSourceTools` (Teammates uses it) | **Leaves** in Workforce |
| Projects' callers: Shift Manager's devteam, the Claude Code style lab, `goals/projects` | **Leaves alone**, re-imported |

| Adds | Existing piece considered | Verdict |
|---|---|---|
| `@flow-state-dev/projects` | Leaving them in Workforce; removing them ([D1](DECISIONS.md#d1)) | **New package**, moved code; nothing new written |

| The debt | |
|---|---|
| **Removes** | About 3,800 lines from Workforce, and every import from Projects into it |
| **Adds** | One package whose callers are a host being removed and a lab. Paid when they go: one package to delete |
| **Leaves** | Projects themselves, for their callers to keep or drop |

**Net: down for Workforce, flat overall.**

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** Projects out of Workforce,
nothing broken. If wrong: Projects kept alive in a package for apps on their way out.

**[The debt](#whats-already-here-and-the-debt), flat overall.** If wrong: a package nobody grows.

1. **[D1](DECISIONS.md#d1) · Move Projects to `@flow-state-dev/projects`, rather than remove
   them now.** If wrong: we carry 3,800 lines in a package for one lab and a host being removed.
   **The one to weigh, and the issue's whole question** (the full ask is in the card).

**Open: none.** D1 carries a recommendation; approving the set takes it.

Improvement · new `@flow-state-dev/projects` + `workforce` + `shift-manager` + `labs/claude-code-style` (imports) · large · epic [FIX-3307](../../epics/FIX-3307/SPEC.md) · blocked by FIX-3310
