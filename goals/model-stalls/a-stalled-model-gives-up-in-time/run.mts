/**
 * model-stalls › it a stalled model gives up in time (FIX-861).
 *
 * Real `fsdev run`, real AI SDK (`@ai-sdk/openai`'s chat model through
 * `createAiSdkModelResolver`), against two local HTTP servers this runner
 * starts: one that accepts a call and then stalls, one that answers. Each leg is
 * one turn of the `stalls` flow (`app/fsdev.config.mts`); every turn starts at
 * once, so the run takes as long as its longest leg (`override`, ~5.5 minutes).
 *
 * Each leg reads the turn's end and its items from the run's capture: the
 * `error` item the person sees, and the assistant message. Never the adapter's
 * or the resolver's internals.
 *
 * Run: pnpm tsx goals/model-stalls/a-stalled-model-gives-up-in-time/run.mts
 * Control: GOAL_CONTROL=no-limit (every generator gets `timeout: false`).
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KITCHEN_SINK, messageText, readCapture, stopProcessGroup, type CapturedItem } from "../../lib/index.mts";
import { goal, here } from "../../lib/goal.mts";
import { answeringServer, stallingServer } from "./servers.mts";

const CONFIG = here(import.meta.url, "app", "fsdev.config.mts");
/** The stalling server's `late` mode answers after this: past Node's 300-second `fetch` limit. */
const LATE_MS = 320_000;
/** Slack on every "within the limit" bound, for `fsdev run`'s own start. */
const SLACK_MS = 10_000;

/** One leg's turn: the action, how long it may run before it counts as still running, and what came back. */
interface Turn {
  exit: number | null;
  /** Killed at the leg's deadline: the turn was still running. */
  killed: boolean;
  items: CapturedItem[];
  success: boolean | undefined;
  /** When the turn's block started and when its error item landed, from the items' own clocks. */
  startedAt?: number;
  errorAt?: number;
  /** Wall clock from the turn's last item to the process's own exit. */
  exitLagMs?: number;
}

/** Each leg's action and the most it may run (its limit plus 30s for a stall, longer for an answer). */
const LEGS = {
  a: { action: "first", deadlineMs: 2_000 + 30_000 },
  b: { action: "mid", deadlineMs: 2_000 + 30_000 },
  c: { action: "fallback", deadlineMs: 2_000 + 30_000 },
  d: { action: "unstreamed", deadlineMs: 3_000 + 30_000 },
  e: { action: "default", deadlineMs: 240_000 + 30_000 },
  f: { action: "override", deadlineMs: LATE_MS + 60_000 },
} as const;

type LegId = keyof typeof LEGS;

/** Run one `fsdev run` of `action`, killing its process group at `deadlineMs`. */
function runTurn(scratch: string, env: Record<string, string>, leg: LegId): Promise<Turn> {
  const { action, deadlineMs } = LEGS[leg];
  const input = join(scratch, `${leg}-input.json`);
  const capture = join(scratch, `${leg}-capture.json`);
  writeFileSync(input, JSON.stringify({ message: `Leg ${leg}: say something.` }));
  const childEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("FSDEV_")) childEnv[k] = v;
  const child = spawn(
    "pnpm",
    ["fsdev", "run", "stalls", action, "--input-file", input, "--capture", capture, "--quiet", "--config", CONFIG],
    { cwd: KITCHEN_SINK, env: { ...childEnv, ...env }, stdio: "ignore", detached: true }
  );
  return new Promise((resolve) => {
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      stopProcessGroup(child, "SIGKILL");
    }, deadlineMs);
    child.on("exit", (exit) => {
      clearTimeout(timer);
      const exitedAt = Date.now();
      if (killed || !existsSync(capture)) {
        resolve({ exit, killed, items: [], success: undefined });
        return;
      }
      const parsed = readCapture(capture);
      const trace = parsed.items.find((i) => i.type === "block_trace" && i.blockName === action);
      const error = parsed.items.find((i) => i.type === "error");
      const lastTs = Math.max(...parsed.items.map((i) => Number(i.ts ?? 0)));
      resolve({
        exit,
        killed,
        items: parsed.items,
        success: parsed.result.success,
        startedAt: typeof trace?.startedAt === "number" ? trace.startedAt : undefined,
        errorAt: typeof error?.ts === "number" ? error.ts : undefined,
        exitLagMs: exitedAt - lastTs,
      });
    });
  });
}

const errorItem = (turn: Turn) => turn.items.find((i) => i.type === "error");
const assistantText = (turn: Turn) =>
  turn.items.filter((i) => i.type === "message" && i.role === "assistant").map(messageText).join("\n");
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

await goal("model-stalls › it a stalled model gives up in time", { model: "n/a", issue: "FIX-861" })
  .control("no-limit", {
    mustFail: ["a:ended", "b:ended", "c:ended", "d:ended"],
    legs: ["a", "b", "c", "d"],
  })
  .setup(async ({ scratch, defer, control, say }) => {
    const sentence = `The answer is ${randomUUID().slice(0, 8)}.`;
    const stall = await stallingServer(LATE_MS);
    const answer = await answeringServer(sentence);
    defer(() => stall.close());
    defer(() => answer.close());
    const env = { STALL_URL: stall.url, ANSWER_URL: answer.url, GOAL_CONTROL: control };
    const only = process.env.GOAL_LEGS?.split(",").map((s) => s.trim());
    const active = (Object.keys(LEGS) as LegId[]).filter(
      (id) => (only === undefined || only.includes(id)) && (control === "" || ["a", "b", "c", "d"].includes(id))
    );
    say(`starting ${active.length} turns at once; the longest takes about ${seconds(LEGS[active.at(-1)!].deadlineMs)}`);
    const turns = new Map(active.map((id) => [id, runTurn(scratch, env, id)]));
    return { sentence, stall, answer, turn: (id: LegId) => turns.get(id)! };
  })
  .leg("a", "a model that sends nothing, not even headers, ends the turn as failed in time, naming firstChunkMs", async ({ turn, check, includes, evidence }) => {
    const t = await turn("a");
    if (!check("ended", !t.killed, "the turn was still running 30s past its 2s limit")) return;
    const error = errorItem(t);
    check("failed", t.success === false && error !== undefined, `the turn did not fail with an error item (success ${t.success})`);
    check("timeout-error", error?.code === "timeout_error", `error code ${error?.code}`);
    includes("names-limit", String(error?.message), "sent nothing for 2s (timeout.firstChunkMs)", "the error item");
    const took = (t.errorAt ?? Infinity) - (t.startedAt ?? 0);
    check("in-time", took <= 2_000 + SLACK_MS, `failed after ${seconds(took)}`);
    evidence(`failed after ${seconds(took)}: "${error?.message}" (${error?.code})`);
  })
  .leg("b", "a model that stops mid-answer ends the turn in time, naming chunkMs, with its text shown once", async ({ turn, check, includes, equal, evidence }) => {
    const t = await turn("b");
    if (!check("ended", !t.killed, "the turn was still running 30s past its 2s limit")) return;
    const error = errorItem(t);
    check("failed", t.success === false && error !== undefined, `the turn did not fail with an error item (success ${t.success})`);
    check("timeout-error", error?.code === "timeout_error", `error code ${error?.code}`);
    includes("names-limit", String(error?.message), "stopped sending for 2s (timeout.chunkMs)", "the error item");
    equal("delta-once", assistantText(t).split("Partly there").length - 1, 1, "times the streamed delta shows");
    const took = (t.errorAt ?? Infinity) - (t.startedAt ?? 0);
    check("in-time", took <= 2_000 + SLACK_MS, `failed after ${seconds(took)}`);
    evidence(`failed after ${seconds(took)}: "${error?.message}"; partial text kept once`);
  })
  .leg("c", "a fallback list skips a model that sent nothing, and the next one answers", async ({ turn, sentence, stall, answer, check, includes, evidence }) => {
    const t = await turn("c");
    if (!check("ended", !t.killed, "the turn was still running 30s past its 2s limit")) return;
    check("completed", t.success === true, `the turn did not complete (error: ${errorItem(t)?.message})`);
    includes("answered-by-second", assistantText(t), sentence, "the assistant message");
    check("tried-each-once", stall.calls.get("first") !== undefined && answer.calls.get("fixed") === 1, `calls: stall ${JSON.stringify([...stall.calls])}, answer ${JSON.stringify([...answer.calls])}`);
    check("exits-cleanly", t.exit === 0 && (t.exitLagMs ?? Infinity) < 15_000, `exit ${t.exit}, ${seconds(t.exitLagMs ?? NaN)} after its last item`);
    evidence(`answered "${sentence}" from the second server`);
  })
  .leg("d", "an unstreamed structured-output call that never returns fails in time, naming stepMs", async ({ turn, check, includes, evidence }) => {
    const t = await turn("d");
    if (!check("ended", !t.killed, "the turn was still running 30s past its 3s limit")) return;
    const error = errorItem(t);
    check("failed", t.success === false && error !== undefined, `the turn did not fail with an error item (success ${t.success})`);
    check("timeout-error", error?.code === "timeout_error", `error code ${error?.code}`);
    includes("names-limit", String(error?.message), "no answer within 3s (timeout.stepMs)", "the error item");
    const took = (t.errorAt ?? Infinity) - (t.startedAt ?? 0);
    check("in-time", took <= 3_000 + SLACK_MS, `failed after ${seconds(took)}`);
    evidence(`failed after ${seconds(took)}: "${error?.message}"`);
  })
  .leg("e", "a generator that sets no timeout fails a stalled call after 4 minutes", async ({ turn, check, includes, evidence }) => {
    const t = await turn("e");
    if (!check("ended", !t.killed, "the turn was still running at 4.5 minutes")) return;
    const error = errorItem(t);
    check("timeout-error", error?.code === "timeout_error", `error code ${error?.code}`);
    includes("names-limit", String(error?.message), "sent nothing for 4 minutes (timeout.firstChunkMs)", "the error item");
    const took = (t.errorAt ?? 0) - (t.startedAt ?? 0);
    check("at-4-minutes", took >= 240_000 && took <= 250_000, `failed after ${seconds(took)}`);
    evidence(`failed after ${seconds(took)}: "${error?.message}"`);
  })
  .leg("f", "a raised limit with its own fetch outlasts Node's 5 minutes and completes", async ({ turn, check, includes, evidence }) => {
    const t = await turn("f");
    if (!check("ended", !t.killed, "the turn was still running a minute after the server answered")) return;
    check("completed", t.success === true, `the turn did not complete (error: ${errorItem(t)?.message})`);
    includes("answered", assistantText(t), "The late answer arrived.", "the assistant message");
    check("exits-cleanly", t.exit === 0 && (t.exitLagMs ?? Infinity) < 15_000, `exit ${t.exit}, ${seconds(t.exitLagMs ?? NaN)} after its last item`);
    evidence(`completed after the server's ${seconds(LATE_MS)} silence`);
  })
  .run();
