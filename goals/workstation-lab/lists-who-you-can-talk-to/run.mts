/**
 * Goal check: a worker says how apps offer it (`userSession`), Workstation lists
 * by it, and nothing on the server refuses by it (FIX-3349). `flow-state start`
 * over a folder of four workers (ongoing, as-needed, none, a coder), its page
 * in a real browser, and a real model for the messages and the task. See
 * goal.md for the contract.
 *
 * Sessions are opened with the plain API client, by worker id, so no client
 * that picks a session for you stands between the check and the server.
 *
 * Run:      pnpm tsx goals/workstation-lab/lists-who-you-can-talk-to/run.mts
 * Controls: GOAL_CONTROL=ignore-user-session | refuse-open | refuse-message, same command (goal.md → Controls).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { randomInt } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createClient } from "@flow-state-dev/client";
import { errorText } from "@flow-state-dev/core/helpers";
import { taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { loadFixture, stopProcessGroup } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { itemsOf, sleep, startWorkstation, workstationStore, type Fsd } from "../lab.mts";

const KINDS = ["ongoing", "as-needed", "none", "coder"] as const;
type Kind = (typeof KINDS)[number];
type Worker = { key: string; name: string; description: string; says?: string; flow: string; harness?: string };
type Team = { name: string; under: string; idPrefix: string; workers: Record<Kind, Worker>; task: string };
const { teams } = loadFixture<{ teams: Team[] }>(import.meta.url);
const RUNS = Number(process.env.GOAL_RUNS ?? 3);
const USER = "u_goal";
const BOARD = "tasks";
/** How long one message, or one task from filing to its end, may take. */
const TURN_MS = 4 * 60_000;

/** One served folder: its team, a client on it, and the two sessions opened with each worker, or why one wasn't. */
type Lab = { name: string; team: Team; fsd: Fsd; origin: string; workdir: string; opened: Record<Kind, Array<{ id: string } | { refused: string }>> };

const idOf = (team: Team, kind: Kind) => `${team.idPrefix}${team.workers[kind].key}`;

/** Write the folder's four workers: each says its `userSession` only where the fixture has one. */
function writeWorkers(workdir: string, team: Team): void {
  for (const kind of KINDS) {
    const { key, name, description, says, flow, harness } = team.workers[kind];
    const dir = join(workdir, ".flow-state", "workforce", team.under, key);
    mkdirSync(dir, { recursive: true });
    const lines = [
      `name: ${name}`,
      `description: ${description}`,
      ...(flow === "agent" ? [] : [`flow: ${flow}`]),
      ...(harness === undefined ? [] : [`harness: ${harness}`]),
      ...(says === undefined ? [] : [`userSession: ${says}`]),
      ...(kind === "ongoing" ? [`delegates: [${idOf(team, "none")}]`] : []),
    ];
    writeFileSync(join(dir, "WORKER.md"), `---\n${lines.join("\n")}\n---\n\nYou are ${name}. Do what you are asked, and answer in one short line.\n`);
  }
}

async function serve(ctx: LegContext, team: Team, run: number): Promise<Lab> {
  const name = `${team.name}-${run + 1}`;
  const dir = join(ctx.scratch, name);
  const workdir = join(dir, "workdir");
  writeWorkers(workdir, team);
  const { child, origin } = await startWorkstation(dir, USER, { GOAL_HARNESS: "stub", GOAL_HARNESS_STEP_MS: "200" }, workdir);
  ctx.defer(() => stopProcessGroup(child));
  const fsd = createClient({ userId: USER, baseUrl: origin });
  const opened = {} as Lab["opened"];
  for (const kind of KINDS) {
    opened[kind] = [];
    for (let n = 0; n < 2; n += 1) {
      opened[kind].push(
        await fsd
          .flow(team.workers[kind].flow)
          .createSession({ state: { workerId: idOf(team, kind) } })
          .then(({ id }) => ({ id }), (error: unknown) => ({ refused: errorText(error) })),
      );
    }
  }
  ctx.say(`${name}: served, sessions opened`);
  return { name, team, fsd, origin, workdir, opened };
}

/** The names on the page's list of workers, once it has held still for three seconds. */
async function listed(origin: string): Promise<string[]> {
  const browser = await launchChromium();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(origin);
    const entries = page.locator('nav[aria-label="Workers"] button[data-worker]');
    await entries.first().waitFor({ timeout: 60_000 });
    let names: string[] = [];
    for (let still = 0; still < 3_000; still += 500) {
      const now = await entries.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("data-worker") ?? ""));
      if (now.join() !== names.join()) still = 0;
      names = now;
      await sleep(500);
    }
    return names;
  } finally {
    await browser.close();
  }
}

/** Send `message` to a session as its user: how the request ended, and what the worker said back. */
async function say(fsd: Fsd, flow: string, sessionId: string, message: string): Promise<{ status: string; reply: string }> {
  try {
    const sent = await fsd.flow(flow).send("respond", { message }, { sessionId });
    await sent.wait({ timeoutMs: TURN_MS });
    const status = (await fsd.sessions.requests(sessionId, { limit: 20 })).find((request) => request.id === sent.id)?.status ?? "missing";
    const reply = (await itemsOf(fsd, sessionId)).filter((item) => item.type === "message" && item.role === "assistant" && item.requestId === sent.id);
    return { status, reply: reply.flatMap((item) => item.content ?? []).map((part) => part.text ?? "").join("") };
  } catch (error) {
    return { status: `refused: ${errorText(error)}`, reply: "" };
  }
}

/** Run `body` over every served folder, and floor the count. */
async function each(ctx: LegContext & { labs: Lab[] }, body: (lab: Lab, fail: (tag: string, what: string) => void) => Promise<void>): Promise<void> {
  await Promise.all(ctx.labs.map((lab) => body(lab, (tag, what) => ctx.fail(tag, `${lab.name} · ${what}`))));
  ctx.over("folders graded", ctx.labs);
}

await goal("workstation-lab › it lists who you can talk to", { model: "openai/gpt-6-luna", issue: "FIX-3349", needs: ["AI_GATEWAY_API_KEY"] })
  // The setting read by nobody: every worker is offered.
  .control("ignore-user-session", {
    patches: [{ module: "packages/workforce/src/workers/user-session.ts", from: String.raw`if \(taskSessionsOnly\(flow\)\) return "none";`, to: 'return "as-needed";' }],
    mustFail: ["list:background", "list:built-in"],
    legs: ["list"],
  })
  // The server takes the setting for a rule about opening.
  .control("refuse-open", {
    patches: [
      {
        module: "packages/workforce/src/workers/installation.ts",
        from: String.raw`(if \(typeof workerId !== "string" \|\| workerId\.length === 0\) \{)`,
        to: 'if (input.via !== "dispatch" && standard.get(workerId)?.declared.userSession === "none") return { ok: false, message: "this worker takes no session of yours" };\n    $1',
      },
    ],
    mustFail: ["open:stored"],
    legs: ["open"],
  })
  // The server opens the session, then takes the setting for a rule about messages.
  .control("refuse-message", {
    patches: [
      {
        module: "packages/workforce/src/agent-worker-flow.ts",
        from: String.raw`: sequencer\(\{ name: "agent-user-turn", inputSchema \}\)\.step\(run\)`,
        to: ': sequencer({ name: "agent-user-turn", inputSchema }).map((input, ctx) => { if (installation?.standardWorker(verifiedWorkerOf(ctx.session) ?? "")?.declared.userSession === "none") throw new Error("this worker takes no message of yours"); return input; }).step(run)',
      },
    ],
    mustFail: ["talk:answered"],
    legs: ["open", "talk"],
  })
  .setup(async (ctx) => {
    const labs: Lab[] = [];
    for (let run = 0; run < (ctx.control === "" ? RUNS : 1); run += 1) labs.push(...(await Promise.all(teams.map((team) => serve(ctx, team, run)))));
    return { labs };
  })
  .leg("list", "the page lists the workers you talk to, and no other", async (ctx) => {
    await each(ctx, async ({ name, team, origin }, fail) => {
      const names = await listed(origin);
      const offered = (kind: Kind) => names.includes(team.workers[kind].name);
      if (!offered("ongoing") || !offered("as-needed")) fail("offered", `a worker to talk to is missing: ${names.join(", ")}`);
      if (offered("none") || offered("coder")) fail("background", `a worker nobody talks to is listed: ${names.join(", ")}`);
      // Plugin Manager and Plugin Builder run on one flow, so only the workers' own files tell them apart.
      if (!names.includes("Plugin Manager") || names.includes("Plugin Builder")) fail("built-in", `the built-in team's list is wrong: ${names.join(", ")}`);
      ctx.evidence(`${name}: ${names.join(", ")}`);
    });
  })
  .leg("open", "the server opens two sessions with every worker, and stores them", async (ctx) => {
    await each(ctx, async ({ team, workdir, opened }, fail) => {
      const db = new DatabaseSync(workstationStore(workdir), { readOnly: true });
      try {
        const stored = db.prepare("SELECT id, data FROM sessions").all() as Array<{ id: string; data: string }>;
        const kept = KINDS.flatMap((kind) =>
          opened[kind].map((session) => {
            if ("refused" in session) return `${kind}: ${session.refused}`;
            const found = stored.find(({ id }) => id === session.id || id.endsWith(`:${session.id}`));
            const worker = found === undefined ? undefined : (JSON.parse(found.data) as { state?: { workerId?: string } }).state?.workerId;
            return worker === idOf(team, kind) ? "stored" : `${kind}: ${session.id} is stored for ${worker ?? "nobody"}`;
          }),
        );
        const distinct = new Set(KINDS.flatMap((kind) => opened[kind].flatMap((session) => ("id" in session ? [session.id] : [])))).size;
        if (distinct !== 8 || kept.some((line) => line !== "stored")) fail("stored", `wanted eight sessions, got ${distinct}: ${kept.filter((line) => line !== "stored").join(" | ")}`);
      } finally {
        db.close();
      }
    });
  })
  .leg("talk", "a second session with each worker answers you, but a coder's", async (ctx) => {
    await each(ctx, async ({ name, team, fsd, opened }, fail) => {
      await Promise.all(
        KINDS.map(async (kind) => {
          const second = opened[kind][1]!;
          const word = `kestrel-${randomInt(1_000, 9_999)}`;
          const { status, reply } = "id" in second ? await say(fsd, team.workers[kind].flow, second.id, `Reply with exactly this and nothing else: ${word}`) : { status: "never opened", reply: "" };
          ctx.evidence(`${name} · ${kind}: ${status}, ${JSON.stringify(reply.slice(0, 80))}`);
          const answered = status === "completed" && reply.includes(word);
          if (kind !== "coder" && !answered) fail("answered", `the ${kind} worker gave no answer (${status}): ${reply.slice(0, 200)}`);
          // As before this setting: its own flow takes a user's message only in a session where a task has started.
          if (kind === "coder" && answered) fail("coder", `the coder answered outside a task: ${reply.slice(0, 200)}`);
        }),
      );
    });
  })
  .leg("task", "a worker nobody talks to still does the task it is given", async (ctx) => {
    await each(ctx, async ({ name, team, fsd, opened }, fail) => {
      const from = opened.ongoing[0]!;
      if (!("id" in from)) return fail("done", `the ongoing worker's session never opened: ${from.refused}`);
      const { flow } = team.workers.ongoing;
      const { status, reply } = await say(fsd, flow, from.id, team.task.replace("{none}", team.workers.none.name));
      type Task = { id: string; assignee?: string; status: string };
      const tasks = await ctx.until(
        async () => (await fsd.view(taskListViewRef(flow, BOARD), {}, { sessionId: from.id })).value as Task[],
        (all) => all.length > 0 && all.every((task) => ["done", "failed", "cancelled"].includes(task.status)),
        { ms: TURN_MS, every: 1_500 },
      );
      const said = tasks.map((task) => `${task.assignee} ${task.status}`).join(", ") || `none filed (${status}): ${reply.slice(0, 200)}`;
      if (tasks.length !== 1 || tasks[0]!.assignee !== idOf(team, "none") || tasks[0]!.status !== "done") fail("done", `wanted one task, done by ${idOf(team, "none")}: ${said}`);
      ctx.evidence(`${name}: ${said}`);
    });
  })
  .run();
