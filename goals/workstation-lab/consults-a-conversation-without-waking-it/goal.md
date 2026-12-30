# workstation-lab › it consults a conversation without waking it

**Issue:** FIX-2173

**Outcome:** A worker answers a question from what the user already said in another of their conversations, in its own turn, without waking that conversation: it runs nothing there and writes nothing there. Another user's conversation is refused as one that doesn't exist.

**Input:** `fixtures/input.json`: two wordings (a venue, a booth number), each a line to say and a question to ask, and the leg 2 question. The value is drawn each run (`Hall K-41`-shaped, a new letter and number every time), so it is in no worker file, project or other conversation. **Held out**: another wording and value pass a correct lab.

**Signal:** `fsdev dev --app @flow-state-dev/workstation/app --config lab.config.mts` on a copy of the lab's workers and a fresh store, driven over HTTP. The lab takes every request as its own user, so leg 2's second user needs a host that tells the two apart: `lab.config.mts` here is the lab's own host (`openWorkstation`) with its `user` option, taking each request as the user its client signed in as (`signedInClient` in `../lab.mts`).

- **Leg 1** (Workstation): the user says the line to `teammates.writer` in writer's conversation, then asks `teammates.chief-of-staff` the question in Lead's.
  - `value-named`: Lead's reply contains the value.
  - `reading-names-it`: a consult in that turn returned a reading that contains the value. The lab's memory (user-scoped episodic and semantic facts) also carries what writer heard to Lead, so Lead can name the value with no consult at all; the reply alone proves nothing here.
  - `writer-not-woken`, `writer-unchanged`: writer's conversation has the same number of requests and items as before the question.
  - `no-message`: the message log has no row.
  - `utility-model`: the consult's answer ran on `gpt-6-luna`, the lab's `models.intents.utility`, not Lead's model. Its message is kept off the client, so this one is read from the lab's SQLite store.
- **Leg 2** (Workstation): a second user asks their own Lead to read the first user's writer conversation by its id.
  - `no-value`: neither the reply nor the consult result holds the value.
  - `refused-no-session`: the turn holds a consult refused `no_session`. A turn with no consult FAILS; it does not pass on the model declining.

Each leg passes in 3 runs of 3 (`GOAL_RUNS`, default 3).

**Anti-game:** Graded on the replies, the sessions' requests and items, the message log, and the store. The value is drawn per run. In the Workstation lab it reaches Lead two ways, a consult and the lab's user memory, so leg 1 also needs a consult's reading that holds it and the consult's answer on the utility model.

**Model:** real: `openai/gpt-5.4-mini`, consults on `openai/gpt-6-luna`.

**Run:** `pnpm tsx goals/workstation-lab/consults-a-conversation-without-waking-it/run.mts` (needs `AI_GATEWAY_API_KEY`; build the lab's pages first: `pnpm --filter @flow-state-dev/workstation build`).

**Controls:** each on the same command:

- `GOAL_CONTROL=no-consult`: Lead's file (in the goal's copy of the tree) doesn't name `consultSessions: [consult]`. `reading-names-it` and `utility-model` must FAIL; `value-named` can still pass, from memory. Leg 2's `refused-no-session` FAILS too (no consult call).
- `GOAL_CONTROL=no-owner-check`: the engine's owner rule, shared by `sessions.read` and `sessions.history`, skips its user check as the server loads it (a scratch patch to `request-sessions.ts`). `no-value` must FAIL; `refused-no-session` goes red with it (the consult goes through).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-10-29 | 1052e82f+ | openai/gpt-5.4-mini, openai/gpt-5.4, gpt-6-luna | PASS | 3 of 3 runs, before *reading names it* was added; every consult ran on gpt-6-luna; writer 1/8 → 1/8 requests/items; session A 1 → 1 |
| 2026-10-29 | 1052e82f+ | openai/gpt-5.4-mini | FAIL (expected) | `no-consult`: only [1] *utility model* and [2] *refused no_session* red; lead still named the value, from the lab's user memory. Led to *reading names it* |
| 2026-10-29 | 1052e82f+ | openai/gpt-5.4-mini | FAIL (expected) | `no-owner-check`: [2] *no value* (the consult read the other user's conversation and returned its value) and *refused no_session* |
| 2026-10-29 | 1052e82f+ | openai/gpt-5.4-mini, openai/gpt-5.4, gpt-6-luna | PASS | 3 of 3 runs with *reading names it*; both wordings drawn; writer 1/8 → 1/8; session A 1 → 1 |
| 2026-10-29 | 1052e82f+ | openai/gpt-5.4-mini | FAIL (expected) | `no-consult`: [1] lead messaged writer instead (writer 1 → 3 requests, 2 log rows), no reading, no utility model; [2] no consult |
| 2026-10-30 | 863a0e13 | gpt-6-luna | PASS | Closure run (FIX-2156). 3 of 3 |
| 2026-10-30 | 863a0e13 | gpt-6-luna | FAIL (expected) | `no-owner-check`: [2] *no value*, *refused no_session*, all 3 runs |
| 2026-10-30 | 07753056 | gpt-6-luna | PASS | Closure re-run after #4262. 3 of 3 |
| 2026-10-30 | 07753056 | gpt-6-luna | FAIL (expected) | `no-owner-check`: [2] *no value*, *refused no_session*, all 3 runs |
| 2026-11-20 | 5a30c190 | gpt-6-luna, openai/gpt-5.4 | FAIL | FIX-2763, 1 run. Leg 1 green; leg 2 threw 403 on the second user's conversation: the lab takes every request as its own user |
| 2026-11-20 | 5a30c190 + FIX-2763 | gpt-6-luna, openai/gpt-5.4 | PASS | 3 of 3 on `lab.config.mts`. Every consult on gpt-6-luna; writer 1/5 → 1/5, 1/7 → 1/7, 1/5 → 1/5; session A 1 → 1 |
| 2026-11-20 | 5a30c190 + FIX-2763 | gpt-6-luna | FAIL (expected) | `no-owner-check`, 1 run: [2] *no value* and *refused no_session*: the consult read the other user's value |
| 2026-11-20 | 5a30c190 + FIX-2763 | gpt-6-luna | FAIL (expected) | `no-consult`, 1 run: [1] *reading names it*, *writer not woken* (lead messaged writer, 1 → 4 requests), *writer unchanged*, *no message*, *utility model*; [2] no consult |
