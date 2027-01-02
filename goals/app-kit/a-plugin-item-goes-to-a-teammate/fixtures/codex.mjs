#!/usr/bin/env node
/**
 * A stand-in for the Codex program: it notes what Codex was sent (its standard input, as the Codex
 * SDK writes it) in `GOAL_ASKED`, then answers as `codex exec --experimental-json` does.
 */
import { appendFileSync } from "node:fs";

let sent = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) sent += chunk;
appendFileSync(process.env.GOAL_ASKED, `${JSON.stringify({ to: "coder", sent })}\n`);
for (const event of [
  { type: "thread.started", thread_id: "thr_goal" },
  { type: "turn.started" },
  { type: "item.completed", item: { id: "item_0", type: "agent_message", text: "Read it." } },
  { type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } },
])
  process.stdout.write(`${JSON.stringify(event)}\n`);
