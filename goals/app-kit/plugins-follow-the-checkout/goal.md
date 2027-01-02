# app-kit › plugins follow the checkout Workstation runs from

**Issue:** FIX-3551
**Outcome:** Someone running Workstation from a checkout sees and installs every plugin in its `plugins/` folder, and after a `git pull` and a start runs the new versions of those they installed, except any copy that was changed.
**Input:** The app kit's real `start` (its restart parent and start secret; `start.mjs`, `host.mts`) over a scratch folder trusted with `flow-state init --trust`, with the built pages, and headless Chromium. The checkout is a scratch `git clone`, named to the host by the in-process override `WorkstationAppOverrides.plugins`; which folder a real start picks is `packages/workstation/test/app-folder/checkout-plugins.test.ts`'s. Five small plugins at `1.0.0`, each with a page that draws its own words, installed from *Discover* with one approval. Then one has *Update automatically* turned off in its panel, and one is changed by a Plugin Builder draft, staged and applied through the guarded flow its card calls (the draft's files are written by the goal, as Plugin Builder's tool would). The upstream commits `1.1.0` of each and a sixth plugin; the clone pulls; Workstation starts again. Names and words carry a random part per run, so any others must pass too.
**Signal:**
- `a:found`: *Discover* lists each plugin in the clone, and after one approval and one restart each one's page draws its first words.
- `b:plain-updated`: its page draws the new version's words.
- `b:changed-kept`: the copy the draft changed still draws the draft's words.
- `b:switched-off-kept`: the one with updates off still draws the old words.
- `b:asks-first`: the one whose new version adds a key still draws the old words, and its row names the key.
- `b:broken-goes-off`: with an update whose code throws as it loads, Workstation is up, that plugin draws no page, and its row says what was thrown and offers *Review and turn on*.
- `b:found`: the plugin the pull added is on *Discover*, with *Install*.
**Anti-game:** A version is graded by the words the running plugin's page draws, never by the enable record, the list or the version shown: all three can be right while the old code runs.
**Model:** n/a (no model is called)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/plugins-follow-the-checkout/run.mts` on Node 24 (about 90 seconds)
**Controls:** the first two patch the code as it loads, nothing written to the checkout.
- `GOAL_CONTROL=update-anything`: every newer version goes in. Must fail `b:changed-kept`, `b:switched-off-kept` and `b:asks-first`.
- `GOAL_CONTROL=no-folder`: Workstation reads no folder, as before this issue. Must fail `a:found`. Runs leg a.
- `GOAL_CONTROL=update-works`: the breaking plugin's new version loads. Must fail `b:broken-goes-off`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2027-01-01 | claude/project-thread-hybk5a on `5fb8fbd28` (pre-commit) | n/a | PASS | Linux container, Node 24. Plain draws 1.1.0, changed its draft's words, paused and asks 1.0.0; the row names the key and where it goes; the broken one is off with what it threw |
| 2027-01-01 | same | n/a | FAIL (expected) | `update-anything`: changed-kept, switched-off-kept, asks-first, each page drawing 1.1.0 |
| 2027-01-01 | same | n/a | FAIL (expected) | `no-folder`: found (no Discover tab) |
| 2027-01-01 | same | n/a | FAIL (expected) | `update-works`: broken-goes-off (its page draws 1.1.0) |
