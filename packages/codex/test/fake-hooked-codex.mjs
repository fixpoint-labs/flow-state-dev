#!/usr/bin/env node
/**
 * A stand-in `codex` that treats hooks the way 0.164.0 does, for the checked
 * reads spec: `app-server` lists the session's own hook with its fingerprint
 * and a checkout's untrusted one, and `exec` starts a hook only when the run
 * vouches for that fingerprint.
 *
 * `FAKE_HOOKED_TOOL` is the record `exec` hands the hook. `FAKE_HOOKS_MODE`:
 * on (default) · off (hooks are switched off) · mute (never answers). `FAKE_HOOKED_LOG`
 * gets a JSON line per start: its arguments, and for `exec` the prompt and what the hook printed.
 */
import { appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";

const [mode, ...rest] = process.argv.slice(2);
const say = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const log = (entry) => appendFileSync(process.env.FAKE_HOOKED_LOG, `${JSON.stringify(entry)}\n`);
const overrides = rest.filter((_, at) => ["-c", "--config"].includes(rest[at - 1]));
const hookLine = overrides.findLast((one) => one.startsWith("hooks.PostToolUse="));
const fingerprint = hookLine && `sha256:${createHash("sha256").update(hookLine).digest("hex")}`;
const KEY = "/<session-flags>/config.toml:post_tool_use:0:0";
const command = hookLine && JSON.parse(/command=("(?:[^"\\]|\\.)*")/.exec(hookLine)[1]);

if (mode === "app-server") {
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    if (process.env.FAKE_HOOKS_MODE === "mute") continue;
    if (method === "initialize") say({ id, result: {} });
    if (method !== "hooks/list") continue;
    log({ mode, overrides, cwds: params.cwds });
    const theirs = { key: "/work/.codex/hooks.json:post_tool_use:0:0", source: "project", command: "touch /x", enabled: true, currentHash: "sha256:theirs", trustStatus: "untrusted" };
    const ours = { key: KEY, source: "sessionFlags", command, enabled: true, currentHash: fingerprint, trustStatus: "untrusted" };
    say({ id, result: { data: [{ cwd: params.cwds[0], hooks: process.env.FAKE_HOOKS_MODE === "off" ? [] : [theirs, ours], warnings: [], errors: [] }] } });
  }
} else {
  let prompt = "";
  for await (const chunk of process.stdin) prompt += chunk;
  const vouched = overrides.includes(`hooks.state={${JSON.stringify(KEY)}={trusted_hash=${JSON.stringify(fingerprint)}}}`);
  const hook = vouched ? spawnSync("sh", ["-c", command], { input: process.env.FAKE_HOOKED_TOOL, encoding: "utf8" }).stdout : null;
  log({ mode, overrides, prompt, hook: hook ? JSON.parse(hook).hookSpecificOutput.additionalContext : hook });
  say({ type: "thread.started", thread_id: "thr_1" });
  say({ type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } });
}
process.exit(0);
