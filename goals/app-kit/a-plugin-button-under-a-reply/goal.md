# app-kit › a plugin's button under a teammate's reply, beside Copy, that acts on that reply

**Issue:** FIX-3365
**Outcome:** A plugin puts its own buttons under a teammate's reply, beside Copy, and each one acts on that reply and says what is true of that reply.
**Input:** `fixtures/lab.config.mts`: Workstation's own host (`packages/workstation/host.mts`) on a fresh store and a scripted model, with two plugin kits that require the `workstation` kit: `reply-notes` (a button that reads *Start note*, or *Open note* once the plugin holds a note on that reply, and the sheet it opens) and `broken` (a button that throws). Workstation's pages are built once from a copy of its source and know no plugin. Two teammates; one reply of the second has the same words as the clicked one. Held-out: any other reply text, button words or sheet must pass too.
**Signal:**
- `a:waits`: while the model pauses half way through a reply, that reply has Copy and no plugin button.
- `a:beside-copy`: each finished reply has Copy, then *Start note*; pointed at, both show, in one row.
- `a:above`: pointed at, they stand above the reply's top right corner, no wider than they need.
- `a:quiet`: the plugin whose button throws draws nothing, and the console has it once, not once per reply.
- `a:right-reply`: *Start note* on the second of three replies opens a sheet that quotes it and names its teammate and conversation.
- `a:label`: then only that reply reads *Open note*: not the other teammate's reply of the same words, nor a reply that comes later.
- `a:from-record`: a note the plugin gets for the first reply with no click turns that one to *Open note*.
- `a:opens-existing`: *Open note* shows the note there is, and no second one.
- `b:kept`: the same after the server is killed and started again, in a new browser profile.
- `c:none`: with the plugins removed, each reply has only Copy.
- `c:listed`: `listPluginSlots`, called in Plugin Manager's conversation, returns `workstation.replyButtons`.
**Anti-game:** A hollow pass keeps the label in the browser, or matches a reply by its place or its words. So it reads only what headless Chromium draws under each reply and in the sheet, the console, and the slot tool's own answer; never a button's props or the plugin's records. The plugin's `start` always adds a note, so a button that starts where it should open leaves a second one to see. Setup throws when the two same-worded replies differ, or when the paused reply isn't half written.
**Model:** n/a (scripted)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-button-under-a-reply/run.mts`
**Controls:**
- `GOAL_CONTROL=newest-reply`: every button is told the conversation's newest reply. Must fail `a:right-reply`.
- `GOAL_CONTROL=fixed-label`: the button's words ignore the plugin's notes. Must fail `a:label`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-22 | fix/FIX-3365 (pre-push) | n/a | FAIL (expected) | `newest-reply`: a:right-reply, the sheet quoted question 3's reply, not question 2's; also a:label, a:from-record, a:opens-existing, b:kept, which read the same wrong reply |
| 2026-12-22 | fix/FIX-3365 (pre-push) | n/a | FAIL (expected) | `fixed-label`: a:label, all four replies read Start note; also a:from-record, a:opens-existing, b:kept |
| 2026-12-22 | fix/FIX-3365 (pre-push) | n/a | FAIL (expected) | by hand, the wait for a finished reply and the page root's `onCaughtError` taken out: a:waits and a:quiet, and nothing else in leg a |
| 2026-12-22 | fix/FIX-3365 (pre-push) | n/a | PASS | Start on the second of three opens the sheet on question 2's reply; labels then Start, Open, Start, Start; Researcher's same words read Start; Open, Open, Start, Start after the outside note, a reload, a restart and a new profile; Copy only with no plugin; the slot is listed |
| 2027-01-01 | FIX-3548 (pre-push) | n/a | PASS | with `a:above` added; buttons are drawn as icons, read by their words |
