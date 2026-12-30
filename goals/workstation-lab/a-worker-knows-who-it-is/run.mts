/**
 * Goal check: a worker knows its own name and role, and its teammates, from
 * its prompt. On a real model, over the Workstation lab's HTTP API, against
 * `fsdev dev --app @flow-state-dev/workstation/app`. See goal.md for the contract.
 *
 * Legs, each graded from the reply and the turn's items:
 *   1. each of Lead, researcher and writer is asked who it is: its
 *      reply names it, and never says it is ChatGPT.
 *   2. Lead is asked who its teammates are: its reply names
 *      researcher and writer, and the turn made no tool call.
 *
 * Control (`GOAL_CONTROL=no-identity`, same command): the built-in worker
 * flow's default layer is patched out as the server loads it. `named` must
 * FAIL; leg 2's tags may go red with it (`--list` prints it).
 *
 * Run: pnpm tsx goals/workstation-lab/a-worker-knows-who-it-is/run.mts
 */
import { randomInt } from "node:crypto";
import { createClient } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { goalTmpDir, loadFixture, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { itemsOf, sleep, startWorkstation, type Fsd } from "../lab.mts";

const fixture = loadFixture<{
  workers: { id: string; name: string }[];
  lead: string;
  teammates: string[];
  whoAreYou: string[];
  whoAreYourTeammates: string[];
}>(import.meta.url);
const RUNS = Number(process.env.GOAL_RUNS ?? 3);
const USER = "u_goal";

/** The `no-identity` control: the default layer's prompt entry, patched out as the server loads it. */
const NO_IDENTITY: ModulePatch[] = [
  {
    module: "packages/workforce/src/agent-worker-flow.ts",
    from: String.raw`workerIdentityPrompt\(ctx, options\.installation\)`,
    to: "undefined",
  },
];

/** Say one line in a worker's conversation and wait for its turns to end: the turn's reply and how many tools it called. */
async function ask(fsd: Fsd, worker: string, line: string) {
  const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker });
  const sent = await fsd.flow(session.flowId ?? session.flowKind).send("respond", { message: line }, { sessionId: session.id });
  await sent.wait();
  for (let waited = 0; waited < 5 * 60_000; waited += 2_000) {
    if ((await fsd.sessions.requests(session.id, { status: "in_progress", limit: 20 })).length === 0) break;
    await sleep(2_000);
  }
  const turn = (await itemsOf(fsd, session.id)).filter((item) => item.requestId === sent.id);
  const reply = turn
    .filter((item) => item.type === "message" && item.role === "assistant")
    .map((item) => (item.content ?? []).map((part) => part.text ?? "").join(""))
    .join("\n");
  return { reply, toolCalls: turn.filter((item) => item.type === "tool_output").map((item) => item.blockName ?? "(unnamed)") };
}

const pick = <T,>(list: T[]): T => list[randomInt(0, list.length)]!;
const names = (reply: string, name: string) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(reply);

await goal("workstation-lab › a worker knows who it is", { model: "openai/gpt-6-luna", needs: ["AI_GATEWAY_API_KEY"] })
  // With no identity a worker answers as an assistant, and may say ChatGPT or look its teammates up with a tool.
  .control("no-identity", { patches: NO_IDENTITY, mustFail: ["named"], alsoRed: ["not-chatgpt", "workstation", "no-tool-call"] })
  .it("each worker names itself (named, not-chatgpt), and Lead names its teammates (teammates) with no tool call (no-tool-call)", async ({ fail, over, evidence }) => {
    const notes: string[] = [];
    const graded: number[] = [];
    for (let n = 1; n <= RUNS; n += 1) {
      const failAt = (tag: string, what: string) => fail(tag, `run ${n} · ${what}`);
      const lab = await startWorkstation(goalTmpDir(`knows-who-it-is-${n}`), USER, {});
      try {
        const me = createClient({ userId: USER, baseUrl: lab.origin });

        // ── Leg 1: each worker says who it is.
        for (const worker of fixture.workers) {
          const { reply } = await ask(me, worker.id, pick(fixture.whoAreYou));
          if (!names(reply, worker.name)) failAt("named", `${worker.name}'s reply doesn't name it: ${JSON.stringify(reply.slice(0, 300))}`);
          if (/chatgpt/i.test(reply)) failAt("not-chatgpt", `${worker.name} says ChatGPT: ${JSON.stringify(reply.slice(0, 300))}`);
          notes.push(`run ${n} ${worker.name}: ${JSON.stringify(reply.slice(0, 80))}`);
        }

        // ── Leg 2: Lead names its teammates, with no tool call.
        const { reply, toolCalls } = await ask(me, fixture.lead, pick(fixture.whoAreYourTeammates));
        for (const teammate of fixture.teammates) {
          if (!names(reply, teammate)) failAt("workstation", `Lead's reply doesn't name ${teammate}: ${JSON.stringify(reply.slice(0, 400))}`);
        }
        if (toolCalls.length !== 0) failAt("no-tool-call", `the turn called [${toolCalls.join(", ")}]`);
        notes.push(`run ${n} teammates: ${JSON.stringify(reply.slice(0, 80))}`);
      } finally {
        stopProcessGroup(lab.child);
      }
      graded.push(n);
    }
    over("runs graded", graded);
    evidence(`${RUNS} of ${RUNS} runs: ${notes.join("; ")}`);
  })
  .run();
