/**
 * tool-limits › it a hung tool is stopped in time (FIX-3432).
 *
 * Real `fsdev run`, real AI SDK (`@ai-sdk/openai`'s chat model through
 * `createAiSdkModelResolver`) against a local scripted model, and a real MCP
 * client (`@ai-sdk/mcp`) against a local MCP server over Streamable HTTP. Each
 * leg is one `fsdev run` of the `limits` flow (`app/fsdev.config.mts`), all
 * started at once, except `stop`, which serves the flow in-process and stops
 * the request through `@flow-state-dev/client` (`app/stop.mts`).
 *
 * Each leg reads what a client sees (the run's capture: the tool's
 * `tool_output` item, the assistant's answer, how the turn ended) beside what
 * only the outside sees: the MCP server's log of when the client dropped a
 * request, and the tick file the counting tool writes.
 *
 * Run: pnpm --dir goals exec tsx tool-limits/a-hung-tool-is-stopped-in-time/run.mts
 * Controls: GOAL_CONTROL=no-limit (every MCP server gets `timeoutMs: false`);
 * GOAL_CONTROL=base (the goal copied onto the base commit's own tree and install).
 */
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { messageText, readCapture, REPO_ROOT, stopProcessGroup, type CapturedItem } from "../../lib/index.mts";
import { checkoutFor } from "../../lib/checkout.mts";
import { goal, here } from "../../lib/goal.mts";
import { mcpServer, modelServer, type HeldRequest, type ModelServer } from "./servers.mts";

const GOAL_DIR = here(import.meta.url);
/** How long the scripted model waits after a tool result before it answers: the process outlives every limit graded. */
const WAIT_MS = 4_000;
/** How long a leg may run before it counts as still waiting: its limit, for every attempt, plus 30s. */
const STILL_WAITING_MS = 30_000;
const TOOL = "mcp__hang__wait";

const LEGS = {
  "mcp-default": { limitMs: 60_000, attempts: 1 },
  "mcp-own": { limitMs: 2_000, attempts: 1 },
  "mcp-relay": { limitMs: 2_000, attempts: 1 },
  "mcp-connect": { limitMs: 2_000, attempts: 1 },
  stopped: { limitMs: 1_000, attempts: 1 },
  retry: { limitMs: 1_000, attempts: 3 },
} as const;
type LegId = keyof typeof LEGS;

interface Turn {
  killed: boolean;
  /** Wall clock when the process exited. */
  exitedAt: number;
  items: CapturedItem[];
  success: boolean | undefined;
  error: string;
  stderr: string;
}

/** Run one `fsdev run` of `leg` in `root`'s tree, killing its process group once it counts as still waiting. */
function runTurn(root: string, scratch: string, env: Record<string, string>, leg: LegId): Promise<Turn> {
  const dir = join(scratch, leg);
  mkdirSync(dir, { recursive: true });
  const input = join(dir, "input.json");
  const capture = join(dir, "capture.json");
  writeFileSync(input, JSON.stringify({ message: `Leg ${leg}: wait for the report.` }));
  const childEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("FSDEV_")) childEnv[k] = v;
  const config = join(root, relative(REPO_ROOT, GOAL_DIR), "app", "fsdev.config.mts");
  const child = spawn("pnpm", ["fsdev", "run", "limits", leg, "--input-file", input, "--capture", capture, "--quiet", "--config", config], {
    cwd: join(root, "apps", "kitchen-sink"),
    env: { ...childEnv, ...env, GOAL_LEG: leg, GOAL_TMP: dir },
    stdio: ["ignore", "ignore", "pipe"],
    detached: true,
  });
  let stderr = "";
  child.stderr!.on("data", (chunk) => (stderr += chunk));
  const { limitMs, attempts } = LEGS[leg];
  return new Promise((resolve) => {
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      stopProcessGroup(child, "SIGKILL");
    }, limitMs * attempts + STILL_WAITING_MS);
    child.on("exit", () => {
      clearTimeout(timer);
      const exitedAt = Date.now();
      if (killed || !existsSync(capture)) return resolve({ killed, exitedAt, items: [], success: undefined, error: "", stderr });
      const parsed = readCapture(capture);
      resolve({ killed, exitedAt, items: parsed.items, success: parsed.result.success, error: JSON.stringify(parsed.result.error ?? ""), stderr });
    });
  });
}

interface StopTurn {
  calledAt?: number;
  stoppedAt?: number;
  status?: string;
  items: CapturedItem[];
}

/** The `stop` leg's driver, `app/stop.mts`, run from `root`'s tree; what it reported. */
function runStop(root: string, env: Record<string, string>): Promise<StopTurn> {
  const childEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("FSDEV_")) childEnv[k] = v;
  const child = spawn("pnpm", ["exec", "tsx", join(root, relative(REPO_ROOT, GOAL_DIR), "app", "stop.mts")], {
    cwd: join(root, "goals"),
    env: { ...childEnv, ...env, GOAL_LEG: "stop" },
    stdio: ["ignore", "pipe", "ignore"],
    detached: true,
  });
  let stdout = "";
  child.stdout!.on("data", (chunk) => (stdout += chunk));
  return new Promise((resolve) => {
    const timer = setTimeout(() => stopProcessGroup(child, "SIGKILL"), 60_000);
    child.on("exit", () => {
      clearTimeout(timer);
      const line = stdout.split("\n").find((l) => l.startsWith("__GOAL__"));
      resolve(line === undefined ? { items: [] } : (JSON.parse(line.slice("__GOAL__".length)) as StopTurn));
    });
  });
}

/** The base control's tree: the PR's base commit, its own install, with this goal folder copied in. */
function baseTree(): { root: string; describe: string } {
  const commit = process.env.GOAL_COMMIT || execFileSync("git", ["-C", REPO_ROOT, "merge-base", "HEAD", "origin/main"], { encoding: "utf8" }).trim();
  const { root, describe } = checkoutFor(commit, "tool-limits");
  cpSync(GOAL_DIR, join(root, relative(REPO_ROOT, GOAL_DIR)), { recursive: true });
  return { root, describe };
}

const toolOutput = (items: readonly CapturedItem[]) => items.find((i) => i.type === "tool_output");
const assistantText = (items: readonly CapturedItem[]) =>
  items.filter((i) => i.type === "message" && i.role === "assistant").map(messageText).join("\n");
/** When a leg's tool result reached the model: the model's second call, by the model server's clock. */
const resultAt = (model: ModelServer, leg: string) => model.calls.get(leg)?.[1]?.receivedAt ?? NaN;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const heldFor = (held: readonly HeldRequest[], leg: string, method = "tools/call") => held.find((h) => h.leg === leg && h.method === method);

interface Tick {
  attempt: number;
  t: number;
}
const ticksOf = (scratch: string, leg: string): Tick[] => {
  const file = join(scratch, leg, "ticks.ndjson");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Tick) : [];
};

/** The MCP legs: a tool result naming the tool and the limit, in time, the request aborted at the server, and the turn answered. */
async function gradeMcpCall(
  t: Turn,
  leg: "mcp-default" | "mcp-own",
  said: string,
  slackMs: number,
  ctx: { held: HeldRequest[]; model: ModelServer; sentence: string; check: (tag: string, ok: boolean, detail: string) => boolean; includes: (tag: string, text: string | undefined, needle: string, what: string) => boolean; evidence: (line: string) => void },
) {
  const { limitMs } = LEGS[leg];
  if (!ctx.check("ended", !t.killed, `the turn was still waiting ${seconds(STILL_WAITING_MS)} past its ${said} limit`)) return;
  const tool = toolOutput(t.items);
  ctx.includes("names-limit", JSON.stringify(tool ?? ""), `tool \\"${TOOL}\\" timed out after ${said}`, "the tool_output item");
  const took = resultAt(ctx.model, leg) - Number(tool?.ts);
  ctx.check("in-time", took <= limitMs + slackMs, `the tool result reached the model ${seconds(took)} after the call`);
  const held = heldFor(ctx.held, leg);
  const late = (held?.droppedAt ?? Infinity) - ((held?.receivedAt ?? 0) + limitMs);
  ctx.check("server-aborted", held?.droppedAt !== undefined && Math.abs(late) <= 2_000, `the server saw the request dropped ${held?.droppedAt === undefined ? "never" : `${seconds(late)} after the limit`}`);
  ctx.check("answered", t.success === true, `the turn did not complete (${t.error})`);
  ctx.includes("next-answer", assistantText(t.items), ctx.sentence, "the assistant message");
  ctx.evidence(`tool result after ${seconds(took)}, server dropped the request ${seconds(late)} after the limit, then the model answered`);
}

await goal("tool-limits › it a hung tool is stopped in time", { model: "n/a", issue: "FIX-3432" })
  .control("no-limit", {
    mustFail: ["mcp-default:ended", "mcp-own:ended", "mcp-relay:ended", "mcp-connect:ended"],
    legs: ["mcp-default", "mcp-own", "mcp-relay", "mcp-connect"],
  })
  .control("base", {
    mustFail: ["stopped:ticks-stop", "retry:no-overlap", "stop:server-aborted"],
    // The tool that runs on keeps `fsdev run` alive, so neither turn ends; and a stop
    // the MCP call never hears leaves the request running past the 4s watch.
    alsoRed: ["stopped:ended", "retry:ended", "stop:cancelled"],
    legs: ["stopped", "retry", "stop"],
  })
  .setup(async ({ scratch, defer, control, say }) => {
    const sentence = `The report is ${randomUUID().slice(0, 8)}.`;
    const model = await modelServer(sentence, WAIT_MS);
    const mcp = await mcpServer();
    defer(() => model.close());
    defer(() => mcp.close());
    const tree = control === "base" ? baseTree() : { root: REPO_ROOT, describe: "this checkout" };
    say(`serving ${tree.describe}`);
    const env = { GOAL_MODEL_URL: model.url, GOAL_MCP_URL: mcp.url, GOAL_CONTROL: control };
    const only = process.env.GOAL_LEGS?.split(",").map((s) => s.trim());
    const want = (id: string) =>
      (only === undefined || only.includes(id)) &&
      (control === "" || (control === "no-limit" ? id.startsWith("mcp-") : ["stopped", "retry", "stop"].includes(id)));
    const turns = new Map((Object.keys(LEGS) as LegId[]).filter(want).map((id) => [id, runTurn(tree.root, scratch, env, id)]));
    const stop = want("stop") ? runStop(tree.root, env) : undefined;
    say(`started ${turns.size + (stop === undefined ? 0 : 1)} legs at once; mcp-default waits out its 60s limit`);
    return { sentence, model, mcp, scratch, turn: (id: LegId) => turns.get(id)!, stop: () => stop! };
  })
  .leg("mcp-default", "an MCP call to a server that never answers ends after 60s with no limit set, and the turn goes on", async ({ turn, mcp, model, sentence, check, includes, evidence }) => {
    await gradeMcpCall(await turn("mcp-default"), "mcp-default", "60s", 10_000, { held: mcp.held, model, sentence, check, includes, evidence });
  })
  .leg("mcp-own", "an MCP server's own timeoutMs ends the call at its limit", async ({ turn, mcp, model, sentence, check, includes, evidence }) => {
    await gradeMcpCall(await turn("mcp-own"), "mcp-own", "2s", 5_000, { held: mcp.held, model, sentence, check, includes, evidence });
  })
  .leg("mcp-relay", "the relay a coding run's tools go through (callTool) ends a held call at the server's limit", async ({ turn, mcp, check, includes, evidence }) => {
    const t = await turn("mcp-relay");
    if (!check("ended", !t.killed, `the relayed call was still waiting ${seconds(STILL_WAITING_MS)} past its 2s limit`)) return;
    check("rejected", t.success === false, `the relayed call did not fail (success ${t.success})`);
    includes("names-limit", t.error, `tool \\"${TOOL}\\" timed out after 2s`, "the action's error");
    const held = heldFor(mcp.held, "mcp-relay");
    const errorAt = Number(t.items.find((i) => i.type === "error")?.ts ?? t.exitedAt);
    const took = errorAt - (held?.receivedAt ?? 0);
    check("in-time", held !== undefined && took <= 2_000 + 5_000, `failed ${seconds(took)} after the server got the call`);
    const late = (held?.droppedAt ?? Infinity) - ((held?.receivedAt ?? 0) + 2_000);
    check("server-aborted", held?.droppedAt !== undefined && Math.abs(late) <= 2_000, `the server saw the request dropped ${held?.droppedAt === undefined ? "never" : `${seconds(late)} after the limit`}`);
    evidence(`rejected ${seconds(took)} after the call, naming the tool and 2s`);
  })
  .leg("mcp-connect", "a server whose tools/list never answers is marked errored at its limit, and the turn goes on without it", async ({ turn, model, sentence, check, includes, evidence }) => {
    const t = await turn("mcp-connect");
    if (!check("ended", !t.killed, `the turn was still waiting ${seconds(STILL_WAITING_MS)} past its 2s limit`)) return;
    check("answered", t.success === true, `the turn did not complete (${t.error})`);
    includes("next-answer", assistantText(t.items), sentence, "the assistant message");
    const bodies = (model.calls.get("mcp-connect") ?? []).map((c) => c.body);
    const offered = bodies.flatMap((b) => ((b.tools ?? []) as Array<{ function?: { name?: string } }>).map((tool) => tool.function?.name ?? ""));
    check("model-called", bodies.length > 0, "the model was never called");
    check("without-its-tools", !offered.some((name) => name.startsWith("mcp__")), `the model was offered ${JSON.stringify(offered)}`);
    includes("reported-errored", t.stderr, `Failed to connect to "hang": MCP server "hang" timed out after 2s`, "fsdev run's log");
    evidence(`turn answered without the server's tools; the log says it errored at 2s`);
  })
  .leg("stopped", "a tool limit stops a tool that reads its signal: its ticks end at the limit while the process runs on", async ({ turn, scratch, check, includes, over, evidence }) => {
    const t = await turn("stopped");
    const all = ticksOf(scratch, "stopped");
    // The tick file is the outside's view and is graded first, even for a run killed as still running.
    // The call's own item gives the clock; with no capture, the tool's first tick, written as it started.
    const tool = toolOutput(t.items);
    const calledAt = tool?.ts !== undefined ? Number(tool.ts) : Math.min(...all.map((k) => k.t));
    // Read 3s after the limit, while the process still ran.
    check("read-while-running", t.exitedAt >= calledAt + 4_000, `the process ended ${seconds(t.exitedAt - calledAt)} after the call, before the read`);
    const ticks = over("ticks read 3s after the limit", all.filter((k) => k.t <= calledAt + 4_000));
    const last = Math.max(...ticks.map((k) => k.t)) - calledAt;
    check("ticks-stop", last <= 1_300, `the tool still ticked ${seconds(last)} after the call`);
    if (!check("ended", !t.killed, "the turn was still running 30s past its 1s limit")) return;
    includes("names-limit", JSON.stringify(tool ?? ""), `tool \\"count\\" timed out after 1s`, "the tool_output item");
    check("answered", t.success === true, `the turn did not complete (${t.error})`);
    evidence(`${ticks.length} ticks, the last ${seconds(last)} after the call`);
  })
  .leg("retry", "with a retry policy each attempt starts after the one before it stopped ticking", async ({ turn, scratch, check, includes, equal, over, evidence }) => {
    const t = await turn("retry");
    const ticks = over("ticks", ticksOf(scratch, "retry"));
    const attempts = [...new Set(ticks.map((k) => k.attempt))].sort((a, b) => a - b);
    equal("three-attempts", attempts, [1, 2, 3], "the attempts that ticked");
    const overlaps = attempts.slice(1).filter((a) => {
      const first = Math.min(...ticks.filter((k) => k.attempt === a).map((k) => k.t));
      const lastBefore = Math.max(...ticks.filter((k) => k.attempt === a - 1).map((k) => k.t));
      return first <= lastBefore;
    });
    check("no-overlap", overlaps.length === 0, `attempts ${JSON.stringify(overlaps)} started while the one before still ticked`);
    if (!check("ended", !t.killed, "the turn was still running 30s past its three 1s attempts")) return;
    includes("names-limit", JSON.stringify(toolOutput(t.items) ?? ""), `tool \\"count\\" timed out after 1s`, "the tool_output item");
    check("answered", t.success === true, `the turn did not complete (${t.error})`);
    evidence(`3 attempts, each after the last tick of the one before`);
  })
  .leg("stop", "a person's stop ends the turn as cancelled, not as a timeout, and reaches the MCP server", async ({ stop, mcp, check, evidence }) => {
    const s = await stop();
    if (!check("stopped", s.calledAt !== undefined && s.stoppedAt !== undefined, "the MCP server never got the call, so nothing was stopped")) return;
    check("cancelled", s.status === "aborted", `the request ended ${s.status}`);
    const timedOut = s.items.filter((i) => JSON.stringify(i).includes("timed out"));
    check("not-a-timeout", timedOut.length === 0, `${timedOut.length} items read as a timeout: ${JSON.stringify(timedOut).slice(0, 300)}`);
    const held = heldFor(mcp.held, "stop");
    const after = (held?.droppedAt ?? Infinity) - (s.stoppedAt ?? 0);
    check("server-aborted", held?.droppedAt !== undefined && after >= 0 && held.droppedAt < held.receivedAt + 2_000, `the server saw the request dropped ${held?.droppedAt === undefined ? "never (watched to 4s)" : `${seconds(after)} after the stop`}`);
    evidence(`request ${s.status}; the server dropped the call ${seconds(after)} after the stop, before the 2s limit`);
  })
  .run();
