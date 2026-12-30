# app-kit › a card in a conversation opens the record it shows

**Issue:** FIX-3413
**Outcome:** A person presses a plugin's card in a conversation and lands on that card's record in the plugin's page.
**Input:** `fixtures/lab.config.mts`: Workstation's own host (`packages/workstation/host.mts`) on a fresh store and a scripted model, with one plugin, `quotes`: a tool that writes a quote's card, the card, and a page. Quoter, a teammate in the fixture's folder, has the tool and is asked for two quotes. Workstation's pages are built once from a copy of its source and know no plugin. Held-out: any other quote must pass too, and `openSheet`, `openTeammate` and `openTask` reach a card the same way.
**Signal:**
- `a:open`: the second card's button opens the page on the second quote.
- `a:back`: Back is the conversation again, with both cards.
**Anti-game:** A hollow pass opens the page with no record, or always the first one. So two cards are drawn, the second is pressed, and the page says which quote it was opened on.
**Model:** n/a (scripted)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-card-opens-its-page/run.mts`
**Controls:**
- `GOAL_CONTROL=item-only`: a card is handed its item and nothing else. Must fail `a:open`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-23 | FIX-3413 (pre-push) | n/a | FAIL (expected) | `item-only`: a:open only, the press did nothing |
| 2026-12-23 | FIX-3413 (pre-push) | n/a | PASS | both signals |
