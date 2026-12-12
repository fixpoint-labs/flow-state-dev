# FIX-3191 · App kit: on a failed restart, restore the last good start's settings once

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **saves a setting that stops the app from starting, then restarts** | The app kit records the failure and the app stays down; Teammates' own copy puts its settings back but does not start again (#6378) | The app kit puts back the settings the app last started with, starts it once more, and the app is up again |
| **edits `settings.json` by hand into bad JSON or a bad value, then restarts from the page** | Not undone: the file fails to load before Teammates' own undo runs (the gap #6378 leaves) | Undone the same way: a settings file that fails to load is a failed start |
| **opens Settings after an undone restart** | Sees "The last start failed at … : …" and settings that look unsaved | Sees the failure, which settings were put back, when they last worked, and where the version that failed is kept, until they dismiss it |
| **runs `start` on a folder whose settings they just broke** | The start fails and says why | Unchanged: a cold start never rewrites settings |

## The goal, and how we'll know it's met

**When a restart the app asked for fails, whether its server fails to build or a settings file
fails to load, the app kit puts back the settings files of the last good start, starts once more,
and the settings page shows what failed and what was put back. Nothing else rewrites settings.**

| Is it the right goal? | |
|---|---|
| **The real need** | "A restart whose start fails restores the last good start's settings once and starts again; the failure and what was rolled back show on the settings page; Teammates drops `recover.ts`" (the issue), and "a settings file that fails to load is a failed start too" (the owner's comment from #6378; the EM's note) |
| **Smaller, and rejected** | "Put the settings back and stop" (Teammates' interim on #6378). The app stays down after a bad save, and the person must find the terminal |
| **Bigger, and not this issue's** | Putting back `.env` keys ([D1](DECISIONS.md#d1)); a history of settings to choose from; undoing a cold start |
| **Not done if** | A settings file that fails to load is not put back · the app does not answer again after one bad restart · a second failure puts anything back · a cold start or a key file is rewritten · the page shows only the message · Teammates still undoes starts itself |

```mermaid
flowchart LR
  G["a good start · title A"] --> S["save title B · fails the build"]
  S -->|"restart · exit 75"| R["the app answers again · new pid · same port"]
  R -->|"title A · file equals last good"| P["PASS"]
  H["hand-written bad JSON · restart"] --> R
  C["a cold start on bad settings"] -->|"file byte for byte as written"| P
  X["control · no rollback"] -.->|"must FAIL · nothing answers"| R
```

The check reads the server over HTTP and the files on disk, never the record's own claim.

| How we verify | |
|---|---|
| **Goal check** | A new goal, `goals/app-kit/a-failed-restart-rolls-back/`, on a fixture app like `a-new-app-starts-from-the-kit`'s · no model · a real browser for the page · run by the implementer at completion, verdict in the implementation PR |
| **Signal** | **a**: after a good start with title A, a save of title B (which the fixture's start hook rejects) and the page's restart, a new pid answers on the same port with title A, and the folder `settings.json` equals its text at the good start. **b**: the same after writing bad JSON by hand. **c**: when every start now fails, the command exits non-zero after exactly two child starts, and `settings.json` is the last good text. **d**: a cold `start` on bad settings exits non-zero and leaves `settings.json` byte for byte as written. **e**: Chromium shows the page naming `title` as put back |
| **Anti-game** | Reads HTTP, pids and files; never `last-failure.json` alone, a helper's return or the view's JSON for legs a to d |
| **Control that must fail** | `GOAL_CONTROL=no-rollback` (the rollback skipped) must FAIL **a**. `GOAL_CONTROL=rollback-cold` (every failed start rolls back) must FAIL **d** |

## What changes

```mermaid
flowchart LR
  subgraph today["Today"]
    T1["the app kit's start · records the failure · app stays down"]
    T2["Teammates' start hook · puts back on any failed build · no retry"]
  end
  subgraph after["After"]
    A1["a good start · records each settings file with its owner"]
    A2["a failed start after exit 75 · puts back · records it"]
    A3["exit 75 · one more start · marked recovering"]
    A4["the page · what was put back"]
  end
  T1 --> A2
  T2 -.->|"deleted"| A2
  A1 --> A2 --> A3
  A2 --> A4
```

The undo moves from Teammates' start hook into the app kit's `start`, around the whole start,
`openAppFolder` included, so a settings file that fails to load is caught too.

**What an app writes:** nothing changes; every app on `createAppCli` gets it.

```diff
  // packages/teammates/server/app.ts (on #6378)
- try { const state = await build(opened); await recordGoodStart(...); return state; }
- catch (error) { await recoverFromFailedStart(...); throw error; }
+ return build(opened);
```

**Docs:** extend the epic's app-kit story page, in its settings section, with what a failed
restart does: what is put back, once, and what the page says. Written at release. A changeset for
`@flow-state-dev/app`, since a saved value can now be undone.

## What stays as it is

- `.env` key files: never put back ([D1](DECISIONS.md#d1)).
- A cold `start`: a failure is recorded and the command exits, as today.
- The one restart parent and exit 75 (ER-5): the retry is one more exit 75.
- Trust: an undo never grants it, never writes an untrusted folder's file, and never moves folder bytes into user scope (A1).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `recover.ts` (`packages/teammates/server/`, on main: the old supervisor's undo and retry) and its interim on #6378 (undo, no retry, any start) | **Superseded**: the same job moves into the kit; Teammates' file is deleted |
| `last-failure.json` (`host/server/last-failure.ts`, FIX-3180), recorded by `createAppCli`'s `start` | **Extended**: an optional record of what was put back |
| The restart parent (`restart-parent.ts`, FIX-3181 D2): exit 75 restarts | **Extended**: the child learns that its start follows an exit 75 |
| `kitSettings(...).write`'s lock and atomic write (`settings.ts`) | **Reused** for writing a file back |
| `SettingsStatus` (`react/plugin-settings.ts`) | **Extended** to say what was put back |
| Other ways to undo a settings change | **None** after this: searched `last-good`, `recover`, `rollback`, `restore` across `packages/`. Today there are two (both Teammates'); this leaves one |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| `last-good.json`: the folder file's in `data/<app>/`, the user file's under `~/.flow-state/` | Teammates' file of the same name | Moved, not a second one; split by owner so folder bytes never reach user scope ([D1](DECISIONS.md#d1)) |
| A recovery marker in the restart parent | Teammates' supervisor's `recovering` | The same bound, moved into the one parent ([D2](DECISIONS.md#d2)) |
| "Follows a restart" for the child | A marker the restart action writes | Any exit 75 counts, not only the page's; the parent already hands the child its ports |

| The debt | |
|---|---|
| **Removes** | Teammates' `recover.ts` and its `last-good.json` (both versions) |
| **Adds** | None beyond the record's field, the one bit and the marker |
| **Leaves** | On a one-person install the user file is put back to this app's last good start, which can undo a change another app made to it in between ([D1](DECISIONS.md#d1) *Locks in*); accepted, and the failed text is kept |

**Net: down.** Two undos, one per app, become one in the kit.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a failed restart, a settings
file that fails to load included, is undone once and the app comes back, and the page says what was
undone. If wrong: a bad save leaves the app down, or a person's edit is lost unexplained.

**[The debt](#whats-already-here-and-the-debt), net down.** If wrong: Teammates keeps a second undo.

1. **[D1](DECISIONS.md#d1) · Only the settings files the start read are put back, never `.env`.** If wrong: a key change that breaks a start stays broken.
2. **[D2](DECISIONS.md#d2) · Put back once, start once more, then stop.** If wrong: one extra failed start before the app stops.
3. **[D3](DECISIONS.md#d3) · The page names what was put back and keeps it until dismissed.** If wrong: a line people find noisy.

**Open: none.** D1 is the one to weigh.

Feature · `app` (+ Teammates' deletion) · small · epic FIX-3165
