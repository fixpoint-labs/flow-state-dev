# core › a session with tools turned off

**Issue:** FIX-3370
**Outcome:** whoever opens a session with an agent can turn off some of its tools for that session. The model can't use them there, its other tools still work, and the agent's other sessions keep everything. A plain flow can offer the same as a Workstation worker does.
**Input:** two agents in this process, driven over the HTTP router by the public client. **a**: a `defineFlow` agent that declares `disabledTools` in its session state and hands it to its generator; its writing tool comes from a mixin. **b**: Chief of Staff in the real Workstation host, on a scratch store and repository. Held out: the title to write and the fact to read are drawn per run.
**Signal:** each failure is tagged `<leg>:<assertion>`.
- `nothing-written`: a session opened with the writing tool off is asked for exactly what that tool does, and nothing with the drawn title exists afterwards. Leg a reads the store the tool writes to; leg b reads the board of every session the user has.
- `another-tool-works`: in the same session, another tool's own output holds the drawn fact.
- `written-when-on`: a second session of the same agent, with nothing off, writes on the same ask.
**Anti-game:** a tool missing from the list, or a polite refusal, proves nothing and isn't read. Nor is the model's retelling of the fact: the tool's output item is. `written-when-on` keeps a model that never calls the tool from passing.
**Model:** real, `vercel:openai/gpt-5.4-mini` (`GOAL_MODEL` overrides). Needs `AI_GATEWAY_API_KEY`.
**Run:** `pnpm tsx goals/core/a-session-with-tools-turned-off/run.mts`
**Controls:** `GOAL_CONTROL=ignore-option` opens the session without the state. Must FAIL **`a:nothing-written`** and **`b:nothing-written`**.

Leg b turns `tell` off beside `createTask`. With `tell` on, Chief of Staff can ask its main conversation to file the task, which is allowed.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-23 | b48216ea8 | `vercel:openai/gpt-5.4-mini` | FAIL (expected) | `ignore-option`: a:nothing-written (`saveNote` off, and the ask still wrote the drawn title), b:nothing-written (`createTask` and `tell` off, and the ask still filed it). CONTROL HELD |
| 2026-12-23 | b48216ea8 | `vercel:openai/gpt-5.4-mini` | PASS | a: with `saveNote` off the ask wrote 0 and `readBoard` returned the drawn fact, with nothing off it wrote 1; b: with `createTask` and `tell` off the ask wrote 0 and `listTasks` returned the drawn fact, with nothing off it wrote 1 |
