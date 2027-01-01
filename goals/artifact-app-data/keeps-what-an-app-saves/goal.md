# artifact-app-data › it keeps what an app saves

**Issue:** FIX-3516
**Outcome:** Someone who saves something in an app made in Artifacts finds it there the next time they open that app: after a reload, after Workstation restarts, and in a fresh browser at a new address, as the desktop app is on each launch.
**Input:** Three fixture apps in `fixture/`, kept as artifacts of one user: a tracker with an *Update* box, a *Log update* button and a *Remove* button on each entry (key `releaseLog`); a reading list that is the same page under the same key name; and a tally that counts under another key. Each run's entries carry a word drawn per run, so no file names them. Held-out: a different app, key names or entry text must pass a correct implementation too. The entry the tracker is given most is `LONG` characters, which the limit allows.
**Signal:** What the app draws in its box, read through its two frames, equals what was entered, in order, at each step and cumulatively: after a reload straight after the press (`a:reload`), after Workstation stops and starts on the same folder (`a:restart`), and in a fresh browser at a new address after another restart (`a:fresh`); a second entry, a 150,000-character entry and a removal come back as written (`a:many`); the reading list, under the same key, starts empty and keeps its own, and the tally counts 3, while the tracker's are unchanged (`a:apart`); version 2 of the tracker, saved between reloads, opens onto the entries (`a:version`).
**Anti-game:** The check never reads the server's record, the frame's storage alone, or text in a fixture's HTML: all three pass while the app starts empty. It writes only through the app's own button, never through storage calls of its own. The reload follows the press at once: two animation frames after it, with no wait for the page to be quiet or for the server. Each list read is graded against a fixed expectation, so an empty read fails or is CAN'T TELL, and never passes. The frames are the production ones: the same sandbox and policy as an app opened from the page.
**Not promised:** a change the app made in the few milliseconds before its page was torn down. The closed box tells the page by a message, and a message still in flight when the page goes is not heard (three presses and a reload at once lose the third). A value past 64 KB at the moment the page closes is not promised either: a browser lets a closing page's request finish only up to that size, so `a:many` gives the person a pause before its reload.
**Model:** n/a — real path, no model. Workstation is served over a fresh folder with this checkout's `plugins/artifacts` packed and added by the real `add`; headless Chromium drives it.
**Run:** `pnpm tsx goals/artifact-app-data/keeps-what-an-app-saves/run.mts`
**Controls:**
- `GOAL_CONTROL=memory-only` the frame's storage as it was before the change: it starts empty, tells no one and is forgotten on reload. Must FAIL every tag: `a:reload`, `a:restart`, `a:fresh`, `a:many`, `a:apart`, `a:version`.
- `GOAL_CONTROL=browser-only` what an app saves goes to the page's own browser storage in place of the server's record. It survives a reload and a restart on one address, and must FAIL `a:fresh`, `a:many` and `a:version`, where the address or the browser is new.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
