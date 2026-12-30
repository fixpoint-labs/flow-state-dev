# app-kit › it draws a UI slot's fill, and keeps a broken one in its place

**Issue:** FIX-3178, FIX-3203 (a fill's stylesheet)
**Outcome:** A plugin adds a component to an app's screen without the app's code changing or its page being rebuilt, and a broken one breaks only its own place.
**Input:** `fixtures/`: a kit (`goal-app`) declaring `panels: slot.keyed(uiSlotValue)`, one plugin kit per fill, each with its own entry under `ui/` (`good` reads a hook and the page's `FlowProvider` user, imports `clsx` and imports its own stylesheet `good.css`; `bad` throws as it draws; `late` is installed only after a restart), a host that signs its callers in by a cookie the page's browser holds and builds and serves the fills at start (a fill's file only to a caller the fills view admits), and a page that draws `<UiSlot kit="goal-app" slot="panels" />` and knows no fill. Held-out: any other fill text, title or non-host library must pass too.
**Signal:**
- `a:good`: the good fill's text is on the page.
- `a:in-place`: the throwing fill's error is drawn, naming its title, while the good fill stays.
- `a:one-react`: the good fill shows the user the page's `FlowProvider` names, read with a hook (only the page's one React and one `@flow-state-dev/react` can), and the browser reports no second React.
- `a:bundled`: the good fill's `clsx` output is on the page: a library outside `HOST_LIBRARIES` came with the fill.
- `a:styled`: the good fill's line is drawn in the colour `good.css` gives it (`rgb(12, 34, 56)`): the stylesheet the fill imports loaded with it.
- `b:late`: after the host restarts with one more plugin, its fill draws. `b:no-rebuild`: the page's bundle is byte-for-byte the one built first.
**Anti-game:** Reads only what headless Chromium draws in the page's `main` (text, and the good line's computed colour) and its `role="alert"` boxes, never the built files, `bundleEntry`'s return or the view's JSON. The page's text lines are floored with `tell.over`. `a:one-react` has no isolating red state of its own: bundling React into the fill (HOST_LIBRARIES without `react`) fails `a:good` with it, since the fill can't draw on a second React.
**Model:** n/a (no model is called)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-ui-slot-fill-draws/run.mts`
**Controls:**
- `GOAL_CONTROL=no-import`: the page is built with a `UiSlot` whose import never lands (the view still lists every fill). Must fail `a:good`; it also fails `a:one-react`, `a:bundled`, `a:styled`, `a:in-place` and `b:late`.
- `GOAL_CONTROL=no-stylesheet`: the page is built with a `UiSlot` that imports every fill and links no stylesheet. Must fail `a:styled`, and only it.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-10 | feat/FIX-3178-ui-slots (pre-push) | n/a | PASS | page: "good fill drawn, 2 times over", "page user: goal-user", "library bundled", alert "The bad panel, in goal-app.panels, stopped. the bad fill threw on purpose"; after restart "late fill drawn after a restart"; page bundle unchanged |
| 2026-12-10 | feat/FIX-3178-ui-slots (pre-push) | n/a | FAIL (expected) | `no-import`: a:good (page shows only "The app's page"), a:one-react, a:bundled, a:in-place, b:late |
| 2026-12-10 | feat/FIX-3178-ui-slots (pre-push, mutation) | n/a | FAIL (expected) | `react` and `react/jsx-runtime` taken out of `HOST_LIBRARIES` by hand, then restored: a:good ("Cannot read properties of null (reading 'useState')" drawn in the good fill's place), a:one-react, a:bundled |
| 2026-12-11 | feat/FIX-3178-ui-slots, Codex round 1 (pre-push) | n/a | PASS | after the host-library shim became an ES module over the page's (default imports read `default`) and fill addresses read against the origin: same page text, alert and late fill; page bundle unchanged |
| 2026-12-11 | feat/FIX-3178-ui-slots, Codex round 1 (pre-push) | n/a | FAIL (expected) | `no-import`: a:good, a:one-react, a:bundled, a:in-place, b:late |
| 2026-12-11 | feat/FIX-3178-ui-slots, UiRenderers on the parent's clients (pre-push) | n/a | PASS | same readings as above |
| 2026-12-11 | feat/FIX-3178-ui-slots, UiRenderers on the parent's clients (pre-push) | n/a | FAIL (expected) | `no-import`: a:good, a:one-react, a:bundled, a:in-place, b:late |
| 2026-12-11 | feat/FIX-3178-ui-slots, architect's reuse cuts (pre-push) | n/a | PASS | same readings as above |
| 2026-12-11 | feat/FIX-3178-ui-slots, architect's reuse cuts (pre-push) | n/a | FAIL (expected) | `no-import`: a:good, a:one-react, a:bundled, a:in-place, b:late |
| 2026-12-11 | feat/FIX-3178-ui-slots, security round (pre-push) | n/a | PASS | the host now signs callers in by a `goal-session` cookie, and a fill's file is served only to a caller the fills view admits: same page text, alert and late fill; page bundle unchanged |
| 2026-12-11 | feat/FIX-3178-ui-slots, security round (pre-push) | n/a | FAIL (expected) | `no-import`: a:good, a:one-react, a:bundled, a:in-place, b:late |
| 2026-12-11 | feat/FIX-3178-ui-slots, security round (pre-push, mutation) | n/a | FAIL (expected) | cookie scoped by hand to the view's path, so the view admits the page and its fill imports carry no cookie (only `?userId=`): every fill drawn as "didn't load", a:good, a:one-react, a:bundled, a:in-place, b:late |
| 2026-12-11 | feat/FIX-3178-ui-slots, security round (pre-push, mutation) | n/a | PASS | the host's resolver taken out by hand (no authentication, the framework's development resolver): fills load on the page's `?userId=`, same readings |
| 2026-12-11 | feat/FIX-3178-ui-slots, path leaks (pre-push) | n/a | PASS | browser fills built with whitespace minified (no per-file path comments): same page text, alert and late fill; page bundle unchanged |
| 2026-12-11 | feat/FIX-3178-ui-slots, path leaks (pre-push) | n/a | FAIL (expected) | `no-import`: a:good, a:one-react, a:bundled, a:in-place, b:late |
| 2026-12-11 | feat/FIX-3189-kit-ui-fills (pre-push) | n/a | PASS | the fills route resolves its caller through the engine's `resolveFlowCaller`: same page text, alert and late fill; page bundle unchanged |
| 2026-12-11 | feat/FIX-3189-kit-ui-fills (pre-push) | n/a | FAIL (expected) | `no-import`: a:good, a:one-react, a:bundled, a:in-place, b:late |
| 2026-12-12 | fix/FIX-3203-fill-stylesheet, before the fix (pre-push) | n/a | FAIL (expected) | `good` imports `good.css`, package code as on main: a:styled alone ("rgb(0, 0, 0)", the browser's default); every other signal as before |
| 2026-12-12 | fix/FIX-3203-fill-stylesheet (pre-push) | n/a | PASS | good fill's colour rgb(12, 34, 56); same page text, alert and late fill; page bundle unchanged |
| 2026-12-12 | fix/FIX-3203-fill-stylesheet (pre-push) | n/a | FAIL (expected) | `no-import`: a:good, a:one-react, a:bundled, a:styled, a:in-place, b:late |
| 2026-12-12 | fix/FIX-3203-fill-stylesheet (pre-push) | n/a | FAIL (expected) | `no-stylesheet`: a:styled alone ("rgb(0, 0, 0)") |
