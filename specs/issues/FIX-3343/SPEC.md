# FIX-3343: Workstream rollup

[Decisions](DECISIONS.md) · Epic [FIX-3307](../../epics/FIX-3307/SPEC.md) · Linear [FIX-3343](https://linear.app/fixpoint-labs/issue/FIX-3343)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| looks across many workstreams | reads each progress entry one by one | gets counts: open, done, ended, waiting on a person |
| asks where the open work is | adds up milestones by hand | gets open workstreams counted by milestone |
| wants to know what needs chasing | can't tell; an entry says nothing about when it last moved | sees the open workstreams nothing moved for a week (or a threshold they pick), oldest first |
| reads a finished workstream | — | never sees a done or ended one raised as quiet |

## The goal, and how we'll know it's met

**Goal.** The project-progress read Workforce lost with its workstreams (FIX-3310), rebuilt over the kit's progress entries.

**Met when** tests show: an open workstream with no publish for the threshold reads as quiet; a done or ended one never does, however old; the counts match the entries given; and an entry the real flow publishes carries the time the rollup judges by.

## What changes

One pure function, `rollupWorkstreams(entries, { now?, quietAfterMs? })`, exported from `@flow-state-dev/workstreams`, and one field on the progress entry:

```diff
 workstreamProgressSchema = z.object({
   …
   endedBecause: z.string().nullable(),
+  updatedAt: z.string(), // ISO; stamped on each publish that changes the entry
 })
```

The caller reads the entries (one prefix read on the server, the resource route in a browser) and passes them in. The function reads nothing itself, keeps nothing, and imports only types, so it runs the same in both places.

**Docs:** `apps/docs/docs/build/workstreams.md` gains a short "Rolling up many workstreams" section at release (recorded in the changeset).

## What stays as it is

Who writes and reads the entry (owner writes, the org reads). When it is published (after each turn and before each stop). The package has no browser entry, and this adds none.

## What's already here, and the debt

A short retained spec, written in the implementation PR: the product owner asked for this directly, and it is a small read folded into the signed Workstream Kit epic, so it had no separate spec PR.

Workforce's `project-progress.ts` did this over its own entries and was removed with them. This is the same shape over the kit's entry: counts by status, where the open ones stand, and the quiet list. It drops objectives and due dates, which the kit's entry doesn't have. **Debt:** net neutral. It adds one function and one entry field, and nothing in the kit has to change to use it.

## Sign off

- **Goal:** the rollup above. *If wrong:* one small function to delete.
- **Debt:** neutral. *If wrong:* nothing else depends on it yet.
- **[D1](DECISIONS.md#d1) The entry carries when it was last published.** *If wrong:* one field to drop.
- **Open:** none.

Feature · `@flow-state-dev/workstreams` · S · epic FIX-3307
