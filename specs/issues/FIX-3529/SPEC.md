# FIX-3529 · Workstation: set the keys handed to coding runs in Settings

**Spec** · [Decisions](DECISIONS.md)

## Who feels it, before and after

| Someone who… | Today | After |
|---|---|---|
| **wants coding runs to reach Linear** | Edits `workstation.pass` in `.flow-state/settings.json` by hand, or sets `WORKSTATION_PASS` where the server starts. Settings says nothing | Adds `LINEAR_API_KEY` under Settings → Coding → *Keys for coding runs* and saves |
| **wonders why a run says the key is missing** | Has no way to see which names runs get, or whether the server holds each | Sees each name the server started with, marked *set on the server* or *not set on the server* |
| **pins the list with `WORKSTATION_PASS`** | Nothing shows it | The field shows the pinned names, disabled, naming the variable, as every pinned setting does |

## The goal, and how we'll know it's met

**An operator can see and change, in Settings, which of the server's variables coding runs are handed, and whether the server holds each one, without any key's value being shown or saved.**

| Is it the right goal? | |
|---|---|
| **The real need** | FIX-3524: a run with no `LINEAR_API_KEY` is told to stop and ask the operator to name it. The operator needs a place to do that, and to check it took |
| **Smaller, and rejected** | Only document `workstation.pass` better. The operator still can't see whether the server has the key |
| **Bigger, and not this issue's** | Setting the key's value from the same row. Keys already have their own rows under Accounts; a free-form key store is a new surface (FIX-3234 covers env-only settings) |
| **Not done if** | A value reaches the page, a file or a log · a name is passed that nobody saved · a direct model key is accepted · a pinned list can be edited |

| How we verify | |
|---|---|
| **Check** | `packages/workstation/test/settings-screen.test.tsx`: a folder naming one set and one unset variable shows each correctly; the set one's value is nowhere in the page or the folder; a new name saves to `pass`; an empty folder hands none; `OPENAI_API_KEY` is refused by name; `WORKSTATION_PASS` pins the field |
| **Control that must fail** | Report every name as set (`set: true` in `passedKeys`): the first check fails on the unset name |

## What changes

| Piece | Change |
|---|---|
| `src/lib/coding-harnesses.ts` · `host.mts` | `passedKeys` reads each passed name with `harnessEnv`, the read that hands runs their keys, as `{ name, set }`, and the host puts that in the context view. Coding off: the same states, and the row says no run is handed them (amended by FIX-3532) |
| `flows/lab-context.mts` | The context view carries `pass` |
| `SettingsScreen.tsx` | A *Keys for coding runs* row in Coding: one name per line, saved to `pass`, with the server's list and each one's state below it |
| `CLAUDE.md` | "Linear access" points at the new row |

Saving goes through the existing settings path: `pass` stays `trustedOnly`, so a saved list applies once `flow-state init` confirms it, and the schema's refusals (not a variable name, a direct model key) are unchanged.

## What's already here, and the debt

| | |
|---|---|
| **Reused** | `workstation.pass` and its schema, `WORKSTATION_PASS` pinning, `harnessEnv`, the context view, the Settings row and pinned-row mechanics |
| **Added** | One context field, one row, one small list component |
| **Removed** | Nothing |
| **Net** | No new setting, route or store. The list shows what the server started with, so a newly typed name shows its state only after a restart; the screen says so |
