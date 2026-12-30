# workstation-lab › a plugin draws its card in the conversation

**Issue:** FIX-3333
**Outcome:** A plugin's tool can put a card of the plugin's own design into a worker's conversation.
**Input:** Workstation served over a fresh git folder. The fixture plugin `stage-cards` (`fixture/plugin/`: an org worker `stager`, a `showStage` tool in a `workforce.uses` mixin that writes a `stage-cards:stage` data item, and a fill of `item-renderers.renderers` keyed `data:stage-cards:stage`) is packed and added to the user scope through the real `add`, so the card draws after a start with no page build. The person asks Stager for a playtest card whose title is drawn per run (`Playtest <4 digits>`).
**Signal:** Headless Chromium on Stager's conversation.
- `a:card`: a card drawn by the plugin's fill (`[data-stage-card]`) carries the run's title.
- `a:reply`: Stager's reply still draws as Workstation's own message line.
**Anti-game:** Read from the page's DOM, never the store or the item stream. The title is drawn per run, and only the item's value carries it. A setup check refuses a run where the tool wrote no item.
**Model:** real: the lab's default (needs `AI_GATEWAY_API_KEY`, and Workstation's pages built: `pnpm --filter @flow-state-dev/workstation exec vite build`).
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/a-plugin-draws-its-card/run.mts`
**Control:** `GOAL_CONTROL=no-renderer`: the same plugin without its renderer fill. Must FAIL on `a:card`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-19 | claude/project-thread-bj62st-build (on 1442a547b) | openai/gpt-6-luna | PASS | twice: the plugin's fill draws "PLAYTEST · Playtest <n>" under "Used showStage"; Stager's reply draws as Teammates' message line |
| 2026-12-19 | same | openai/gpt-6-luna | FAIL (expected) | `no-renderer`: the tool wrote the item, no card drawn |
