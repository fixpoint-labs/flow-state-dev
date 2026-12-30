# FIX-2996 · Decisions

[Spec](SPEC.md) · **Decisions**

No call here needs a sign-off. These are recorded so the closure worker doesn't re-derive them.

## The tree

```mermaid
flowchart TD
  I["FIX-2996"] --> A["legs read the disk, a port, a listener"]
  A -.->|"rejected · a run can report what it didn't do"| X1["the run's report"]
  I --> B["real harnesses, signed in on one host"]
  B -.->|"rejected · a stub can't show a vendor sandbox"| X2["the harness stub only"]
  I --> C["findings are bugs under the epic"]
```

Solid edges are what the closure does. Dashed edges lost, and the label says why.

## Decided, not asked

- **Legs read the world, not reports.** Files on disk, requests at a listener the check runs,
  processes by port and group, folders by path.
- **Real harnesses for leg b.** A leg that can't run because a harness isn't signed in is
  INCONCLUSIVE, never PASS, and the run doesn't close the issue.
- **A finished request and a suspended one differ.** FIX-1287 (#5901) removes a `run` folder when
  its request ends and keeps a suspended request's folder for its resume. Leg c checks both: no
  folder after a finished request, and a suspended request's folder kept until it resumes and
  ends. Its start-up sweep reads a ledger of scope keys and never lists `run/`, so a second
  tenant's live folder must survive it.
- **Findings are bugs under the epic**, blocking this issue, never fixed in the closure PR.
- **One commit.** Every check runs on the same `main` commit after the last child merges.
- **FIX-1287 is in the closure** although it is a bug on the direct route: ER-7 is its rule.

## Analysis

**2026-11-28 · run inline by the spec-set author** (no sub-agent tool). **Verdict: right
approach.** Reuse: built on `goals/lib` and the children's goals. New since the epic: FIX-1287's
suspended-request call, **folded** into leg c; FIX-2997's host commit and FIX-2252's Claude Code
remover, **folded** into legs b and c.

## How it got here

- **Filed (Nov 28)** with the epic. **Drafted (Nov 28)** in the epic's spec set.

**Open: none.**
