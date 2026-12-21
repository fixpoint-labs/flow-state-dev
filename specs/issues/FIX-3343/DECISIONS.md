# FIX-3343: Decisions

[Spec](SPEC.md)

```mermaid
graph TD
  I[FIX-3343 rollup] --> D1[D1: the entry carries updatedAt]
  D1 -.->|"no read path surfaces the store's own time"| R1[read the record's updatedAt]
  D1 -.->|"history lines are prose, not dated"| R2[parse a time out of history]
```

<a name="d1"></a>
## D1. The progress entry carries when it was last published

| | |
|---|---|
| **Instead of** | Reading the store record's own `updatedAt`, or dating history lines |
| **Because** | Neither the collection's `list` nor the browser's entries route returns the record's time, and history lines carry none. A quiet workstream can't be told without a time, and widening an engine route for one reader is more than this needs |
| **Locks in** | Every published entry has an ISO `updatedAt`, set by the flow on each publish that changes the entry, so a turn that changes nothing (a repeat open) leaves it alone. A reader can rely on it being there |

## Decided, not asked

- `byStatus` uses the entry's own three statuses; `open` includes the ones waiting on a person, and `waiting` counts those separately.
- `byMilestone` counts only open workstreams: a finished one isn't at a milestone anyone acts on.
- An open workstream waiting on a person can be quiet: that person is who to chase.
- Quiet comes back as the caller's own entries, oldest first, so a storage key the caller attached comes back with them.
- The threshold is seven days (`QUIET_AFTER_MS`), as Workforce's was; the caller can pass its own, and its own `now`.
- No browser entry: the package has none, and the function has no runtime imports, so a later browser entry can export it as is.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Keep objectives and the next due date from Workforce's version | The kit's entry has neither field |
| Store the totals beside the entries | They drift from the entries, and every owner's publish would contend on them |

## Open

None.
