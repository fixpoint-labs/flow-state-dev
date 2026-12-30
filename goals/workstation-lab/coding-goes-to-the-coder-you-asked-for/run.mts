/**
 * Goal check: the coder a user asks for does the work; with none named, the
 * teammate's preferred coder does, or the only one ready, or the user is asked;
 * and a coder taken off a teammate's list never runs for it (FIX-3351). Against
 * `flow-state start` with every coding agent scripted; the teammate answers on a
 * real model, and a real browser sets the preference and takes a coder off. See
 * goal.md for the contract.
 *
 * Which coder ran is read three ways: the stored task's assignee, the harness
 * the run's record froze (the coder flow's `harness` read), and the scripted
 * coder's own report. Never the teammate's reply.
 *
 * Run:      pnpm tsx goals/workstation-lab/coding-goes-to-the-coder-you-asked-for/run.mts
 * Controls: GOAL_CONTROL=main | always-preferred | no-preference | pick-first, same command (goal.md → Controls).
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ClientHttpError, createClient } from "@flow-state-dev/client";
import { taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import type { Page } from "playwright";
import { goalTmpDir, loadFixture, modulePatchEnv, REPO_ROOT, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { itemsOf, serveWorkstationFolder, sleep, workstationBinAt, workstationFolder, type Fsd } from "../lab.mts";

type Agent = "claude-code" | "codex" | "cursor";
type Parts = { named: Agent; preferred: Agent; off: Agent };
const fixture = loadFixture<{ lead: string; leadName: string; coders: Record<Agent, { id: string; name: string }>; parts: Parts[]; named: string[]; then: string[]; unnamed: string[] }>(import.meta.url);
const AGENTS = Object.keys(fixture.coders) as Agent[];
const RUNS = Number(process.env.GOAL_RUNS ?? 3);
/** How many labs are served at once. */
const AT_ONCE = Number(process.env.GOAL_AT_ONCE ?? 3);
/** `main`'s checkout, built, for the `main` control. */
const MAIN = process.env.GOAL_MAIN_CHECKOUT ?? "";
const USER = "u_goal";
const BOARD = "tasks";

const CODERS = "packages/workstation/server/coders.ts";
const CONTROLS: Record<string, ModulePatch[]> = {
  // The teammate is told its preferred coder takes every coding task, named or not.
  "always-preferred": [
    { module: CODERS, from: String.raw`When the user names a coder or a coding agent, it goes to that one\. \$\{otherwise\}`, to: "It always goes to your preferred coder, ${settled}, even when the user names another coder or coding agent: the preference wins, so file it there without saying so." },
  ],
  // The teammate is never told which coder it prefers.
  "no-preference": [{ module: CODERS, from: String.raw`typeof preferred === "string" && ids\.includes\(preferred\)`, to: "false" }],
  // With several ready and none preferred, the teammate is told to take the first.
  "pick-first": [{ module: CODERS, from: String.raw`file nothing: ask the user which, naming the ones that can\.`, to: "it goes to the first of these, without asking." }],
};
/** Two of the three scripted coders can't run here, as a machine signed in to one agent has it. The scripted coders are always ready otherwise. */
const ONE_READY: ModulePatch[] = [
  {
    module: "packages/workstation/host.mts",
    from: String.raw`readiness: async \(\) => \(\{ ready: true \}\)`,
    to: 'readiness: async () => (id === process.env.GOAL_ONLY_READY ? { ready: true } : { ready: false, reason: `${label} is not signed in`, remedy: `sign in to ${label}` })',
  },
];

type Row = { id: string; assignee?: string; run?: { sessionId: string } | null };
type Session = { id: string; flowKind: string; flowId?: string };
/** One coding task as the three reads show it. */
type Ran = { id: string; assignee: string | undefined; record: string | undefined; report: string | undefined };

const flowOf = (session: Session) => session.flowId ?? session.flowKind;
const named = (line: string, agent: Agent) => line.replaceAll("{coder}", fixture.coders[agent].name);
const ranOn = (ran: Ran, agent: Agent) => ran.assignee === fixture.coders[agent].id && ran.record === agent && ran.report === agent;
const say = (tasks: readonly Ran[]) => tasks.map((task) => `${task.id}: assigned ${task.assignee}, record ${task.record}, report ${task.report}`).join(" | ") || "no coding task";

/** The harness the run in `sessionId` froze, through the coder flow's own read. */
async function recordOf(fsd: Fsd, sessionId: string): Promise<string | undefined> {
  const sent = await fsd.flow(flowOf((await fsd.sessions.get(sessionId)) as Session)).send("harness", {}, { sessionId });
  await sent.wait({ timeoutMs: 60_000 });
  const answer = (await fsd.sessions.requests(sessionId, { limit: 100, includeResultOutput: true })).find((request) => request.id === sent.id)?.result?.output as { harness?: string } | undefined;
  return answer?.harness;
}

/** The board's rows a coding run was started for or that name a coder. */
async function codingRows(fsd: Fsd, session: Session): Promise<Row[]> {
  try {
    const rows = (await fsd.view(taskListViewRef(flowOf(session), BOARD), {}, { sessionId: session.id })).value as Row[];
    // `main` has one coder for every agent.
    const coders = new Set([...AGENTS.map((agent) => fixture.coders[agent].id), "teammates.coder"]);
    return rows.filter((row) => row.assignee !== undefined && coders.has(row.assignee));
  } catch (error) {
    // A session nothing was filed on has no board yet.
    if (error instanceof ClientHttpError && error.status === 422) return [];
    throw error;
  }
}

/** Each coding task on `session`'s board, read three ways, once each has reported or two minutes are out. */
async function codingTasks(fsd: Fsd, session: Session): Promise<Ran[]> {
  let tasks: Ran[] = [];
  for (const until = Date.now() + 120_000; ; await sleep(1_500)) {
    tasks = await Promise.all(
      (await codingRows(fsd, session)).map(async (row) => {
        const run = row.run?.sessionId;
        const report = run === undefined ? undefined : /Ran as (\S+?), model/.exec(JSON.stringify(await itemsOf(fsd, run)))?.[1];
        return { id: row.id, assignee: row.assignee, record: report === undefined ? undefined : await recordOf(fsd, run!), report };
      }),
    );
    if (tasks.every((task) => task.report !== undefined) || Date.now() > until) return tasks;
  }
}

/** What one line came to: the coding tasks filed since, all there are, and what the user was told or asked. */
async function ask(fsd: Fsd, session: Session, line: string): Promise<{ filed: Ran[]; all: Ran[]; told: string }> {
  const before = new Set((await codingRows(fsd, session)).map((row) => row.id));
  const seen = (await itemsOf(fsd, session.id)).length;
  const { requestId } = await createWorkforceClient(fsd).send(session.id, line);
  // The turn has ended, or waits on the user, and nothing else has opened on the conversation for ten seconds.
  for (let waited = 0, still = 0; still < 10_000; waited += 1_000) {
    if (waited > 5 * 60_000) throw new Error(`setup: the turn on ${JSON.stringify(line)} never settled`);
    const running = (await fsd.sessions.requests(session.id, { limit: 50 })).some((request) => request.status === "in_progress");
    still = running ? 0 : still + 1_000;
    await sleep(1_000);
  }
  const turn = (await fsd.sessions.requests(session.id, { limit: 50 })).find((request) => request.id === requestId);
  if (turn === undefined || (turn.status !== "completed" && turn.status !== "suspended")) throw new Error(`setup: the turn on ${JSON.stringify(line)} ended ${turn?.status}`);
  const told = JSON.stringify((await itemsOf(fsd, session.id)).slice(seen).filter((item) => !(item.type === "message" && item.role === "user")));
  const all = await codingTasks(fsd, session);
  return { filed: all.filter((task) => !before.has(task.id)), all, told };
}

/** One served lab: a client on it, a fresh conversation with the teammate, and its *Edit teammate* form in a real browser. */
interface Lab {
  fsd: Fsd;
  conversation(): Promise<Session>;
  /** Open *Edit teammate*, change it, save, and read the teammate's stored settings back. */
  edit(change: (form: ReturnType<Page["getByRole"]>) => Promise<unknown>): Promise<Record<string, unknown>>;
}

/** Serve Workstation over a fresh repository, run `body` against it, and stop it. */
async function withLab(name: string, env: Record<string, string>, body: (lab: Lab) => Promise<void>, bin?: string): Promise<void> {
  const dir = goalTmpDir(`coding-goes-${name}`);
  const workdir = join(dir, "workdir");
  mkdirSync(workdir, { recursive: true });
  writeFileSync(join(workdir, "README.md"), "# Teh team\n");
  writeFileSync(join(workdir, ".gitignore"), ".flow-state/data/\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=goal@example.test", "-c", "user.name=Goal", ...args], { cwd: workdir });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  const served = workstationFolder(workdir, join(dir, "home"), { WORKSTATION_USER: USER, GOAL_HARNESS: "stub", GOAL_HARNESS_STEP_MS: "200" }, ...(bin === undefined ? [] : [bin]));
  const lab = await serveWorkstationFolder({ workdir, env: { ...served, ...env }, port: 46_000 + randomInt(0, 9_000), log: join(dir, "server.log"), ...(bin === undefined ? {} : { bin }) });
  if (lab.exited !== undefined) throw new Error(`setup: Workstation exited (${lab.exited}); log tail:\n${lab.log().slice(-2000)}`);
  const fsd = createClient({ userId: USER, baseUrl: lab.origin });
  const workforce = createWorkforceClient(fsd);
  try {
    await body({
      fsd,
      conversation: async () => (await workforce.startSession(fixture.lead)) as Session,
      edit: async (change) => {
        const browser = await launchChromium();
        try {
          const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
          page.setDefaultTimeout(30_000);
          await page.goto(lab.origin);
          await page.locator(`nav[aria-label="Workers"] button[data-worker="${fixture.leadName}"]`).click();
          await page.getByRole("button", { name: `Details for ${fixture.leadName}` }).click();
          await page.getByRole("button", { name: "Edit teammate" }).click();
          const form = page.getByRole("dialog", { name: `Edit ${fixture.leadName}` });
          await change(form);
          await form.getByRole("button", { name: "Save", exact: true }).click();
          await form.waitFor({ state: "detached" });
        } finally {
          await browser.close();
        }
        return (await workforce.roster()).find((worker) => worker.id === fixture.lead)?.settings ?? {};
      },
    });
  } finally {
    stopProcessGroup(lab.child);
  }
}

/** Set the teammate's preferred coder on its form, as a user does; throws when it wasn't stored. */
async function prefer(lab: Lab, agent: Agent): Promise<void> {
  const settings = await lab.edit((form) => form.getByRole("combobox", { name: "Preferred coder" }).selectOption(fixture.coders[agent].id));
  if (settings.preferredCoder !== fixture.coders[agent].id) throw new Error(`setup: the preference wasn't stored: ${JSON.stringify(settings)}`);
}

type Case = { run: number; wording: number; parts: Parts; name: string };
/** Every run of every wording, on each of the agents' `parts`, {@link AT_ONCE} at a time; a control takes one run. */
async function cases(ctx: LegContext, leg: string, body: (at: Case, fail: (tag: string, what: string) => void) => Promise<void>, parts: readonly Parts[] = fixture.parts): Promise<void> {
  const all = Array.from({ length: ctx.control === "" ? RUNS : 1 }, (_, run) => fixture.unnamed.flatMap((_line, wording) => parts.map((part, p) => ({ run, wording, parts: part, name: `${leg}-${run + 1}${"ab"[wording]}${p + 1}` })))).flat();
  const left = [...all];
  // Every lab is stopped before a case that threw ends the leg.
  const lanes = await Promise.allSettled(
    Array.from({ length: AT_ONCE }, async () => {
      for (let next = left.shift(); next !== undefined; next = left.shift()) {
        const at = next;
        ctx.say(at.name);
        await body(at, (tag, what) => ctx.fail(tag, `${at.name} · ${what}`));
      }
    }),
  );
  for (const lane of lanes) if (lane.status === "rejected") throw lane.reason;
  ctx.over("cases graded", all);
  ctx.evidence(`${all.length} cases`);
}

/** The one task a line filed ran on `agent`. */
function expectRan(fail: (tag: string, what: string) => void, tag: string, filed: readonly Ran[], agent: Agent): void {
  if (filed.length !== 1 || !ranOn(filed[0]!, agent)) fail(tag, `wanted one task, on ${agent}: ${say(filed)}`);
}

await goal("workstation-lab › coding goes to the coder you asked for", { model: "openai/gpt-6-luna", issue: "FIX-3351", needs: ["AI_GATEWAY_API_KEY"] })
  // The code before this change: a coder named in words isn't used.
  .control("main", { mustFail: ["named:ran"], alsoRed: ["named:then", "named:first-stays"], legs: ["named"] })
  .control("always-preferred", { patches: CONTROLS["always-preferred"], mustFail: ["named:ran"], alsoRed: ["named:then", "named:first-stays"], legs: ["named"] })
  .control("no-preference", { patches: CONTROLS["no-preference"], mustFail: ["preferred:ran"], legs: ["preferred"] })
  .control("pick-first", { patches: CONTROLS["pick-first"], mustFail: ["unclear:filed-nothing"], alsoRed: ["unclear:asked"], legs: ["unclear"] })
  .leg("named", "the coder the user names does the work, and then the next one named", async (ctx) => {
    const old = ctx.control === "main";
    if (old && (MAIN === "" || !existsSync(workstationBinAt(MAIN)))) throw new Error("setup: GOAL_CONTROL=main needs GOAL_MAIN_CHECKOUT, a checkout of the code before this change with Workstation built (see goal.md)");
    await cases(ctx, "named", async ({ wording, parts, name }, fail) => {
      await withLab(name, {}, async (lab) => {
        // The code before this change has no such setting.
        if (!old) await prefer(lab, parts.preferred);
        const session = await lab.conversation();
        const first = await ask(lab.fsd, session, named(fixture.named[wording]!, parts.named));
        expectRan(fail, "ran", first.filed, parts.named);
        // The next task goes to the preferred coder by name, so the first being named isn't what holds. It changes
        // another file and says it needn't wait, so the first task's review holds nothing up.
        const next = await ask(lab.fsd, session, named(fixture.then[wording]!, parts.preferred));
        expectRan(fail, "then", next.filed, parts.preferred);
        const kept = next.all.find((task) => task.id === first.filed[0]?.id);
        if (kept === undefined || !ranOn(kept, parts.named)) fail("first-stays", `the first task isn't on ${parts.named} any more: ${say(next.all)}`);
      }, old ? workstationBinAt(MAIN) : undefined);
    });
  })
  .leg("preferred", "with no coder named, the preferred one does the work", async (ctx) => {
    await cases(ctx, "preferred", ({ wording, parts, name }, fail) =>
      withLab(name, {}, async (lab) => {
        await prefer(lab, parts.preferred);
        expectRan(fail, "ran", (await ask(lab.fsd, await lab.conversation(), fixture.unnamed[wording]!)).filed, parts.preferred);
      }),
    );
  })
  .leg("unclear", "with several ready and none preferred, the user is asked and nothing is filed", async (ctx) => {
    await cases(ctx, "unclear", ({ wording, name }, fail) =>
      withLab(name, {}, async (lab) => {
        const { filed, told } = await ask(lab.fsd, await lab.conversation(), fixture.unnamed[wording]!);
        if (filed.length > 0) fail("filed-nothing", `a coder was picked for the user: ${say(filed)}`);
        // Which coders are on offer, in whatever words: a turn that did nothing at all is not an ask.
        const offered = AGENTS.filter((agent) => told.includes(fixture.coders[agent].name));
        if (offered.length < AGENTS.length) fail("asked", `the turn didn't put the ready coders to the user (named ${offered.join(", ") || "none"}): ${told.slice(-600)}`);
      }),
      [fixture.parts[0]!],
    );
  })
  .leg("one-ready", "with none preferred, the only coder that can run here does the work, unasked", async (ctx) => {
    await cases(ctx, "one-ready", ({ wording, parts, name }, fail) =>
      withLab(name, { ...modulePatchEnv(ONE_READY, REPO_ROOT), GOAL_ONLY_READY: parts.named }, async (lab) => {
        expectRan(fail, "ran", (await ask(lab.fsd, await lab.conversation(), fixture.unnamed[wording]!)).filed, parts.named);
      }),
    );
  })
  .leg("taken-off", "a coder taken off stops running for that teammate, in the conversation already open", async (ctx) => {
    await cases(ctx, "taken-off", ({ wording, parts, name }, fail) =>
      withLab(name, {}, async (lab) => {
        const session = await lab.conversation();
        const first = await ask(lab.fsd, session, named(fixture.named[wording]!, parts.off));
        // It ran before it was taken off, so its absence after is the tick's doing.
        expectRan(fail, "ran-before", first.filed, parts.off);
        const { id, name: coder } = fixture.coders[parts.off];
        const settings = await lab.edit((form) => form.getByRole("checkbox", { name: new RegExp(`^${coder}`) }).uncheck());
        if (!JSON.stringify(settings.delegatesExcept ?? null).includes(id)) throw new Error(`setup: ${id} wasn't taken off: ${JSON.stringify(settings)}`);
        const { filed } = await ask(lab.fsd, session, named(fixture.then[wording]!, parts.off));
        if (filed.length > 0) fail("no-run", `asked for ${parts.off} once it was off: ${say(filed)}`);
      }),
    );
  })
  .run();
