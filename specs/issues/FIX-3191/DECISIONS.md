# FIX-3191 · Decisions

[Spec](SPEC.md) · **Decisions**

The issue asks three questions: which files, how many tries, and what the page says. Each is a
card. The epic's rules decide the rest, cited where a call leans on one.

## The tree

```mermaid
flowchart TD
  I["FIX-3191"] --> D1["D1 · the settings files the start read"]
  D1 -.->|"rejected · a copy of the keys in data"| X1["settings and .env"]
  I --> D2["D2 · put back once · start once more"]
  D2 -.->|"rejected · the app stays down"| X2["put back · then stop"]
  I --> D3["D3 · the page names what was put back"]
  D3 -.->|"rejected · the save looks lost"| X3["the message alone"]
```

<a name="d1"></a>
## D1 · Only the settings files the start read are put back, never `.env`

| | |
|---|---|
| **Instead of** | Settings and the `.env` key files together |
| **Because** | A key's value does not stop a start: keys are read leniently, and a model call fails later, so an undo would never fire on one. Putting keys back means copying them into the data folder at every good start, a second place keys live, against ER-3's one place for keys. A start fails on settings: a value its kit's `config` rejects, a file that is not JSON, or a value the app's start hook rejects |
| **Locks in** | Each settings file the start read has its own last-good record, kept with the owner of that file. The folder's `.flow-state/settings.json`: in the folder's `data/<app>/last-good.json` (ER-1, ER-2, ER-9). On a one-person install, the user's `~/.flow-state/settings.json`: in the user scope's own `data/<app>/last-good.json` under `~/.flow-state/`, its path from `resolveScopes` (ER-1), never in the working folder. **An undo never moves folder-controlled bytes into user scope**: the user file is written back only from the user-owned record, and the folder file only from the folder's. This matters because user-scope values skip the `trustedOnly` filter (`settings.ts:117–118` filters an unconfirmed kit's values for folder scope only), so a user record a folder writer could edit would bypass A1's confirmation. A multi-principal host's start reads no principal's file (D8, ER-11), so it keeps and restores the folder record only. A file is written back only where it differs from its record. The user file is shared by every folder: putting it back can undo another app's change made since this app's last good start. Accepted, because the failed text is kept (D3) |

![D1, what a failed restart puts back: the settings files the start read, chosen, beside settings and the .env key files. Decides it: no copy of the keys is kept outside .env. A bad key does not stop a start, so neither option would undo it. Locks in: each record is kept with its file's owner, the user file's under ~/.flow-state](figures/d1-what-rolls-back.svg)

It comes down to a copy of the keys: putting `.env` back keeps one in the data folder for no case that fires.

**What would change my mind:** a key change that can stop a start, such as a key the start hook checks.

<a name="d2"></a>
## D2 · Put back once, start once more, then stop

| | |
|---|---|
| **Instead of** | Put back, then stop (Teammates' interim on #6378); or keep walking back until a start works |
| **Because** | The person saved on the page and pressed Restart: the app coming back by itself is what they expect. One retry is enough: the last good settings started before. If they fail now, the cause is not the settings (a removed dependency, a taken port), and more tries hide it. Walking back needs a history, which nobody asked for |
| **Locks in** | An explicit recovery marker bounds it, not file equality: another app can save the shared user file between the undo and the retry's failure, so the files can differ again. As Teammates' supervisor does with `recovering` (`packages/teammates/server/supervise.ts:81–87`), the marker lives in the one restart parent's memory. The child that put settings back tells the parent so as it asks for the retry (exit 75, ER-5); the parent hands the marker to that next child only, and clears it when that child is ready or exits. A child started with it never puts anything back: if it fails, the failure is recorded beside the first and the command exits non-zero. Two starts at most, whatever is saved in between. Kept in memory, the marker can't go stale across commands, and no file writer can set or clear it |

![D2, how many times a failed restart is undone: put back once and start once more, chosen, beside put back and stop. Decides it: the app comes back by itself after a bad save. When the old settings fail too, both stop with the failure kept. Locks in: the second start never puts anything back, bounded by a marker in the restart parent](figures/d2-how-many-tries.svg)

It comes down to the app after a bad save: up again by itself, or down until someone runs `start`.

**What would change my mind:** a failed start that is costly to repeat, such as one that sends a message.

<a name="d3"></a>
## D3 · The page names what was put back, and keeps it until dismissed

| | |
|---|---|
| **Instead of** | The failure message alone (today's `SettingsStatus` line) |
| **Because** | A saved value that comes back changed, with no word why, reads as a save that never happened. The issue asks that "the failure and what was rolled back show on the settings page" |
| **Locks in** | `last-failure.json` (FIX-3180's) gains an optional record of the undo: when the settings put back last worked, each file put back, the setting names that differ (or "the whole file" when the failed text was not JSON), and the failed text itself, kept beside that file's own last-good record (D1), so a user file's text never lands in the working folder. The page shows the message, the names, that time, and the record's path; never the values, which can be commands. It stays until Dismiss (`clearFailure`), as today. Old records, without the field, still read |

![D3, what the page says after a failed restart was undone: the failure and what was put back, chosen, beside the failure message alone. Decides it: the person is told by name that their save was undone, and where their version is kept. Price: the record grows by the names and a path](figures/d3-what-the-page-says.svg)

It comes down to the person's save: told it was undone, or left to guess.

**What would change my mind:** people finding the line noisy; then show it once and fold it.

## Decided, not asked

- **Only a restart the app asked for (exit 75) is undone**, as the issue's title and Teammates'
  old supervisor say. A cold `start` follows the person's own edit at that terminal. `createAppCli`'s
  `start` never watches files (the `app-host` mechanism row), so no file-change restart exists.
- **A settings file that fails to load is a failed start** (the EM's note; the owner's comment
  from #6378's Codex finding `discussion_r4895189933`). The undo wraps the whole start,
  `openAppFolder` included, where `start` records the failure today (`cli.ts`'s `runtime`).
- **A good start** is one whose runtime came up. A port that fails to bind after that is not undone.
- **The child learns its start follows an exit 75** from the restart parent, which already hands
  it its ports (`WatchChild`). How the bit reaches `start` is the implementer's.
- **Writes back take the settings writer's lock and atomic write** (`settings.ts`), so an undo
  can't interleave with another process's save of the user file.
- **Trust (epic A1).** An undo never calls `grantTrust` and never writes an untrusted folder's
  file; the failure is still shown. The folder record holds bytes the folder's writers already
  control, and it goes back only into the folder file, where an unconfirmed kit's `trustedOnly`
  values are still filtered by the confirmation hash. The user record lives where A1 keeps the
  trust record itself, the host OS user's `~/.flow-state/`, out of every folder's reach (D1).
- **The records hold settings text, never keys** (ER-3). The folder's sits beside
  `last-failure.json` in `data/<app>/`, which git ignores (ER-2); the user's is under the user scope.
- **Teammates' `recover.ts`** goes in whichever of this PR and #6378 (FIX-3169) lands second.
  Both undoing at once must not ship.
- **`mechanisms.yaml`'s `app-cli` row** gains the undo in its job.
- **No POC, no checker.** Both premises were read in the code: a settings load fails inside the
  `runtime` callback that records failures, and a plain child's non-75 exit ends the parent. No
  counted facts.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Undo in the restart parent, as Teammates' old supervisor did | The parent is shared with fsdev and Shift Manager and knows no folder |
| File equality as the retry bound (the draft) | Another app's save of the user file between the undo and the retry makes them differ again, and a second undo follows (Codex P2 on #6389) |
| Retry in the same process | A failed start can leave keys in `process.env`; exit 75 gives a clean process |
| Undo on every failed start (#6378's interim) | Rewrites a cold start's hand edit |

## Open

None.

## Implementation notes

Calls the implementer made inside the approved decisions; none moves a gate.

- **The retry is a short state machine.** A start runs as normal → (fails after an exit 75, something put back) the recovery ask → the recovering start → stop. The child marks its start from the restart parent's `WatchChild` (`restarted`, `recovering`), handed to `start`'s runtime as `{ afterRestart, recovering }`.
- **The recovery ask is noted before the exit 75.** The child that put settings back tells the parent (`fsdevDevRecovering`), and exits 75 once the parent answers that it noted it. Exiting at once could let the parent see the exit before the message and start the next child without the mark, which would allow a second undo. The retry stays one more exit 75 (ER-5).
- **No note, no retry (the EM's call on #6391).** If the parent hasn't noted the mark within five seconds, the child exits 1, a failed start's code, and the command stops: an exit 75 then would start a child without the mark, which could put settings back a second time and break D2's two starts. Stopping is safe, since the settings are already back and the failure recorded; the person restarts by hand.
- **A misrouted record write is harmless** (Codex P1 on #6391, including a link swapped in after any check; the EM's call, then the architect pass). No path is checked before a write, since a check can't close that window; three things make a write that lands in the other scope's folder harmless instead:
  - **Names per scope.** The records are `last-good.folder.json` and `last-good.user.json`, and the failed texts `failed-settings.folder.json` and `failed-settings.user.json`, so a redirected write lands on a name the other scope never reads. This supersedes the single `last-good.json` name in D1's card; where each record lives, and whose it is, are unchanged. Before 1.0 the old name isn't read (BP-034): a start with no record for its scope just doesn't roll back.
  - **Each record says whose it is.** A record stores `scope` and `settingsPath`, the absolute path of the settings file it snapshots. A put-back skips a record whose scope or path isn't the file's, with one line naming it.
  - **No link is followed.** A record is read with `O_NOFOLLOW` (a link check right before the open where a platform has none), so a record file that is a link is never read. Records are written through `atomicWriteFile` with mode `0o600`: a randomly named temporary file, then a rename, which replaces a link at the record's name rather than writing through it.
  - **A settings file that is a link gets no undo** (Cursor's security review on #6391; the EM's call). The start's snapshot leaves out a scope whose `settings.json` is a link, with one line, so its target's bytes (the user's, say, with its commands) are never copied into that scope's records. A put-back skips it too: no failed copy, and the link stays a link. No path containment check: the no-link rule covers every cross-scope case.
  - **Recording is best effort, per scope.** A record that can't be written (a record folder that is a dangling link, say) logs one line and costs that scope's next undo, never another scope's or the start.
- **A record folder that is a link to nothing is refused too, and recording is best effort** (Gitar on #6391; the EM's call). A link that doesn't resolve can't be checked for ownership, so that start neither records nor puts back. Writing the good start's record never fails a start that came up: a write error logs one line and costs only the next undo.
- **A settings file that can't be read is a failed start too** (Gitar on #6391): the start's reads happen inside the guard, so the failure is recorded and goes through the same put-back.
- **A put-back that fails part way** (a lock it can't take, a file it can't read or write) stops there: one line names its error, the original failure is recorded with only the files put back before it, and the original error ends the start with no retry, since the settings are half restored (Gitar on #6391).
- **Nothing differs, no retry.** A restart that fails with every file already equal to its record puts nothing back and stops, as a cold start does: the cause is not the settings (D2).
- **The bytes a start read** are read just before `openAppFolder`, and recorded once the runtime comes up; nothing is plumbed out of the settings read.
- **The last-good record is rewritten on every good start**, not only when its text changes (a simplify-review suggestion, not taken): the page's "started at" is then when those settings last started, as D3 says.
- **A write-back is raw text under the settings writer's lock** (`replaceSettingsText` in `settings.ts`), which reads the file under the lock and keeps exactly the text it replaces as the failed copy.
- **D3 records the setting names**, as dotted paths (`undo-app.title`), and "the whole file" when either text isn't a JSON object. The names were not noisy on the failure path, so the fuller record stays.
- **A working root that is the home folder** has one settings file for both scopes; it is the user's, kept and put back once.
- **Why not in the app's `start` hook:** that hook runs after the settings load, so it can't catch a settings file that fails to load.
- **Teammates' `recover.ts` is deleted here.** #6378 merged with it, so this PR removes it and the start hook's own undo: the app kit's `start` is the one undo.
- **The recovery ask stays an IPC note, then exit 75** (the architect pass suggested a code of its own, say 76). Not taken: ER-5 and this spec pin the restart, and the retry with it, to exit 75 (SPEC "What stays as it is": "the retry is one more exit 75"; D2 *Locks in*: "exit 75, ER-5").

## Analysis

2026-12-12 · watermark `origin/main` 80c8c7c9 · run inline by the spec author, since this session
had no sub-agent tool: not the fresh analyst the step asks for. **Right approach.** Reuse: the
failure record, restart parent, settings writer and `SettingsStatus` are extended, nothing new
beside them, and Teammates' copy goes. Keeping a last-known-good config to fall back to is a common
shape, with secrets kept apart; no web research was run. Concern: the shared user file (D1),
recorded with its price.

## How it got here

- **Draft** — framed as moving Teammates' undo into the app kit's `start`, around `openAppFolder`
  too, on FIX-3180's failure record: settings files only, once, named on the page.
- **Round 1 (Codex on bb76a4a8, EM calls)** — the user file's last-good record moved out of the
  working folder into user-owned storage, so an undo never moves folder bytes into user scope; the
  retry is bounded by a recovery marker in the restart parent, not by file equality.
