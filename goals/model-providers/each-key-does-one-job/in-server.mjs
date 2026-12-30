/**
 * Loaded into the Workstation server ahead of its own code (`--import`). It
 * changes nothing the server decides:
 *
 * - its calls to a provider go to the goal's stand-ins (`GOAL_STAND_INS`),
 *   by the host alone, so the real provider packages make real HTTP calls;
 * - each start of the `claude` program is written to `GOAL_CLAUDE_STARTS`,
 *   one JSON line with the environment it was given, and then goes ahead.
 */
import { appendFileSync } from "node:fs";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const HOSTS = ["api.anthropic.com", "api.openai.com", "openrouter.ai", "ai-gateway.vercel.sh", "generativelanguage.googleapis.com"];
const { GOAL_STAND_INS: standIns, GOAL_CLAUDE_STARTS: starts } = process.env;

if (standIns !== undefined && starts !== undefined) {
  const outside = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return HOSTS.includes(url.host) ? outside(`${standIns}/${url.host}${url.pathname}${url.search}`, init) : outside(input, init);
  };

  const spawn = childProcess.spawn;
  childProcess.spawn = (command, args, options) => {
    if (/claude-agent-sdk[^/\\]*[/\\](claude|cli)(\.exe|\.js)?$/.test([command, ...(Array.isArray(args) ? args : [])].find((part) => /claude-agent-sdk/.test(part)) ?? "")) {
      appendFileSync(starts, `${JSON.stringify(options?.env ?? process.env)}\n`);
    }
    return spawn(command, args, options);
  };
  syncBuiltinESMExports();
}
