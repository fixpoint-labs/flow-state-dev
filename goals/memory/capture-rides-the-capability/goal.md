# memory › it captures through the capability

**Issue:** FIX-3134 (child of FIX-3130). The spec's goal check.

**Outcome:** Memory is one capability in Teammates, the devteam and Kitchen Sink. Listed once, it reads and records each answer through an answer point declared on one block per flow, and `afterAnswer` and `beforeAnswer` are gone. The Claude Code-style lab's sessions still get a title, now from a fill on `answerCompleted`.

**Input:** held out. A made-up word is drawn per run. Session 1 mentions it in passing ("my favourite word is …") beside an unrelated question; session 2, same user, a new session, asks for it. Each app runs on its own fsdev config from its own folder: Kitchen Sink's `chat-agent` (its local SQLite profile), Teammates' Chief of Staff on `agent` (a scratch store and a scratch git working folder), and the devteam's Shift Coordinator on `coordinator` (a scratch store, `DEVTEAM_MEMORY_CAPTURE=1`).

**Signal:**
- **a:recalled** — per app, session 2's answer holds the word. A session 1 that files a standing rule fails the leg: a rule would carry the word without memory.
- **b:once** — per app, the memory observer (`memory/observe`) runs exactly once for session 1's one answer.
- **c:listed-once** — a source check: the three apps' files name no `captureFromItems`, `afterAnswer` or `beforeAnswer`, nor does the lab's host; Teammates' host and the devteam's memory pack list `mem.capability` on one line.
- **d:titled** — the lab's `agent` (researcher) and `coordinator` (lead) sessions have a stored title after one turn.

**Anti-game:** Graded on session 2's answer and the stored session title, never on the memory store or a fill's output. The word is drawn per run, so a store left by an earlier run cannot answer, and the answering model never sees it in session 2's own input. Leg b counts the observer's traces in session 1's capture, a real run per answer, not a resolved list. Every graded list is floored with `tell.over`.

**Model:** real — `openai/gpt-6-luna` for memory's observer and the Kitchen Sink, Teammates and lab answers; the devteam's Shift Coordinator answers on its file's model.

**Run:** `pnpm tsx goals/memory/capture-rides-the-capability/run.mts` (needs `AI_GATEWAY_API_KEY`)

**Controls:** each on the same command.
- `GOAL_CONTROL=no-capture`: `capture: false` on each app's listing (Teammates' and Kitchen Sink's sources are planted; the devteam's own switch stays off). Must FAIL **a** in each app.
- `GOAL_CONTROL=double`: Kitchen Sink keeps `.sideChain(mem.captureFromItems)` beside the point. Runs Kitchen Sink's session 1 only. Must FAIL **b** (also red: **c**, which reads the planted source).
- `GOAL_CONTROL=main`: leg c read against the tree before this change: `GOAL_COMMIT`, else the hooks epic's base `9745fb55fb`. Must FAIL **c**. (It read `origin/main` until the closure, FIX-3136, found it green once this change merged there.)

## Verdict log

| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-07 | `fix/fix-3134-memory-capture-hook` | openai/gpt-6-luna (devteam answers on its file's model) | **PASS** | a: all three recalled "vekmorfel81" in a new session; b: one observer run per answer in each; c: clean; d: lab agent titled "Choosing a name for a pet goldfish", coordinator "Choosing a name for a goldfish" |
| 2026-12-07 | `fix/fix-3134-memory-capture-hook` | openai/gpt-6-luna | CONTROL HELD | `no-capture`: a red in all three (Kitchen Sink answered the previous run's word from its dev store, Teammates and devteam had nothing); no other leg red |
| 2026-12-07 | `fix/fix-3134-memory-capture-hook` | openai/gpt-6-luna | CONTROL HELD | `double`: b red, "observer ran 2 times for one answer"; c red on the planted side chain |
| 2026-12-07 | `fix/fix-3134-memory-capture-hook` (review round 1: transitive split, composing `.with()`, `.asTool()` fix) | openai/gpt-6-luna | **PASS** | a, b, c, d green again; "lopetsa64" recalled in all three apps, one observer run per answer |
| 2026-12-07 | `origin/main` sources | n/a | CONTROL HELD | `main`: c red in all four files (`afterAnswer`, `captureFromItems`, the side chain, the lab's `afterAnswer: titler()`) |
| 2026-12-08 | `0fc28da4d5` (`main` at `9b188193e5`), re-run by the closure (FIX-3136) | openai/gpt-6-luna | **PASS** | "zanveklo75" recalled in all three apps, one observer run each, lab titled. Kitchen Sink now runs as a user drawn per run: before, its shared store let session 2 answer an older run's word. `main` control now reads `9745fb55fb` and fails c in all four files. |
