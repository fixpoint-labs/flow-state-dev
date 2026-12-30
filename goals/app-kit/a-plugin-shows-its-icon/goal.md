# app-kit › a plugin shows its icon

**Issue:** FIX-3368
**Outcome:** A person tells plugins apart by their own pictures, before and after installing one, and no picture can do anything but be looked at.
**Input:** The real `flow-state start` over a fresh trusted folder, and three packs made by the real `pack`: the `decision-log` example with its own icon, a plugin that names none, and one whose SVG carries a script, an `onload` and a remote picture pointing at a local server. Held-out: any other SVG's or PNG's colors must pass too.
**Signal:**
- `a:approval`: the example's colors are drawn on its approval, before anything is installed.
- `a:list`: after the approved restart they are drawn on its row.
- `b:neutral`: the plugin without an icon has the page's plug.
- `b:inert`: the hostile icon is drawn, and the local server hears nothing from it.
**Anti-game:** A hollow pass reads the address in the element, which says nothing about whether it draws. So the colors come off a screenshot. Silence proves nothing if the file is harmless, so the same file is then put into the page's markup, where it must reach the server.
**Model:** n/a (no turn runs)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-shows-its-icon/run.mts`
**Controls:**
- `GOAL_CONTROL=not-sent`: the server never reads the icon. Must fail `a:approval`, `a:list` and `b:inert`.

What `pack` refuses is covered by `packages/app/test/plugins.test.ts`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-23 | FIX-3368 (pre-push) | n/a | FAIL (expected) | `not-sent`: all three; every plugin draws the plug |
| 2026-12-23 | FIX-3368 (pre-push) | n/a | PASS | all four signals; the hostile file inline made 1 request |
