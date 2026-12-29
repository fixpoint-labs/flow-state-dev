# harness-manager › a turn records what it spent

**Issue:** FIX-2398 (epic FIX-2369)

**Outcome:** Every app that shows a coding task or a harness turn shows what it spent, in the same words: model, tokens, the vendor's charge when it reported one, and for a turn how long it took. This check covers the turn half at the package: a harness session's turn record carries what the turn spent, however the turn ended.

**Input:** a one-line prompt that asks Claude Code to echo a fresh random token, and a long count to stop mid-run. Any other prompt must pass. An in-memory store.

**Signal:** real Claude Code, in process, signed in with an API key (`CLAUDE_CODE_API_KEY`, else `MY_ANTHROPIC_API_KEY`) so its vendor reports a charge. No tools.

- **t**: after a completed turn, its record's `spend` names the model, `inputTokens + outputTokens > 0`, `costUsd > 0`, and `endedAt ≥ at`.
- **s**: a turn stopped after 8 s still has `spend`, naming `claude-code`.

**Anti-game:** both legs read the turn record from session state, the record a page reads. Nothing reads the harness's handle or its spend report, which exist whether or not the record was written.

**Model:** `claude-haiku-4-5` (override with `GOAL_CLAUDE_MODEL`). Any model Claude Code runs must pass.

**Run:** `pnpm tsx goals/harness-manager/a-turn-records-what-it-spent/run.mts`

**Controls:**

- Today's `main`: the same `run.mts` copied into a worktree of `main` and run there. That flow writes no turn spend, so **t** and **s** FAIL on `spend` being missing. The flow writes the spend inside its turn, before the request publishes its end, so no switch from outside the package can turn it off; the baseline is the control.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-10-31 | implementation branch, on 45cefc5 | claude-haiku-4-5 (API key) | **PASS** | Linux container. **t**: 17,634 in · 73 out · $0.022405, 4.0 s. **s**: stopped, 17,491 in · 4 out, no charge reported for the stopped run. Control `no-turn-spend` FAILED **t** (no spend, no `endedAt`) and **s** (no spend) |
| 2026-10-31 | after merging FIX-2387's branch (with FIX-2384) | claude-haiku-4-5 (API key) | **PASS** | Rerun on the stacked branch. **t**: 17,487 in · 58 out · $0.0221, 3.2 s. **s**: stopped, 17,491 in · 6 out. Control `no-turn-spend` FAILED **t** and **s** again |
| 2026-10-31 | spend written inside the turn (after Codex's ordering finding) | claude-haiku-4-5 (API key) | **PASS** | **t**: 17,489 in · 68 out · $0.0088, 3.1 s. **s**: stopped, 17,493 in · 4 out. The `no-turn-spend` control above no longer bites (it dropped `onFinished`, which no longer writes), so it is retired. Control is now `main` 675f614 in a worktree: **FAILED** **t** (no spend, no `endedAt`) and **s** (no spend) |
