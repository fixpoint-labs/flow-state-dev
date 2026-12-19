/**
 * Goal check: a worker flow declares its three entry points, and nothing
 * else of its task board. See goal.md for the contract.
 *
 *   a  the worker flows (`flows.mts`) compile against the packages' public
 *      exports, as an app compiles them
 *   b  for each team shape in the fixture, on a real engine: a message to the
 *      lead files a task on its task board, the delegate's `onTaskReceived`
 *      takes it, and the lead's `onTaskSettled` hears it end
 *   c  a worker on a flow with a task board whose `delegates:` names no
 *      worker that takes tasks is refused at registration, by name
 *
 * `GOAL_COMMIT=<rev>` runs leg a in that commit's own tree and install (the
 * control: before this change the declaration doesn't compile). Legs b and c
 * run on this checkout only.
 *
 * Run: pnpm tsx goals/workforce-workers/a-worker-declares-its-entry-points/run.mts
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce/kit";
import { errorText } from "@flow-state-dev/core/helpers";
import { REPO_ROOT, RUN_STAMP, actingAs, installWorkers, loadFixture, runGoal, silentLogger, untilIdle, workforceFolders, workforceTree } from "../../lib/index.mts";
import { checkoutFor } from "../../lib/checkout.mts";

type FixtureWorker = { id: string; flow: string; description: string; delegates?: string[] };
type Team = { name: string; workers: FixtureWorker[]; lead: string; filings: Array<{ for: string; goal: string }> };
type Fixture = { teams: Team[]; noTaker: { workers: FixtureWorker[]; lead: string } };

const fixture = loadFixture<Fixture>(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const USER_ID = "u_entry_points";
const ORG_ID = "org_entry_points";

const manifests = (workers: readonly FixtureWorker[]) =>
  workers.map((w) => ({ id: w.id, declared: { flow: w.flow, description: w.description, ...(w.delegates === undefined ? {} : { delegates: w.delegates }) }, body: w.description }));

/** Leg a: compile `flows.mts` in `root`'s tree. The errors in the goal's own files, and how many elsewhere. */
function compileIn(root: string): { own: string[]; elsewhere: number; status: number | null } {
  const at = join(root, relative(REPO_ROOT, HERE));
  if (root !== REPO_ROOT) {
    mkdirSync(at, { recursive: true });
    for (const file of ["flows.mts", "tsconfig.compile.json"]) copyFileSync(join(HERE, file), join(at, file));
  }
  const ran = spawnSync(join(root, "node_modules/.bin/tsc"), ["-p", join(at, "tsconfig.compile.json"), "--pretty", "false"], { cwd: root, encoding: "utf8", timeout: 600_000 });
  const lines = `${ran.stdout ?? ""}${ran.stderr ?? ""}`.split("\n").filter((line) => /error TS\d+/.test(line));
  const own = lines.filter((line) => line.includes("flows.mts"));
  return { own, elsewhere: lines.length - own.length, status: ran.status };
}

await runGoal(async (failures, tell) => {
  const evidence: string[] = [];

  // ---- a. the flows compile against the public exports ----------------------
  const tree = checkoutFor(process.env.GOAL_COMMIT, "workers");
  const compiled = compileIn(tree.root);
  if (compiled.status !== 0 || compiled.own.length > 0) {
    failures.push(`a:compiles · on ${tree.describe}, flows.mts doesn't compile: ${compiled.own.slice(0, 6).join(" | ") || `tsc exited ${compiled.status} with ${compiled.elsewhere} errors elsewhere`}`);
  } else {
    evidence.push(`a: flows.mts compiles on ${tree.describe}`);
  }
  if (tree.root !== REPO_ROOT) return { failures, evidence: evidence.join("; ") };

  // The flows, imported only now: a tree they don't compile in has no legs b and c.
  const { crewFlow, handFlow, quietFlow, heard } = await import("./flows.mts");
  const flows = { crew: crewFlow, hand: handFlow, quiet: quietFlow };

  // ---- b. each team files, takes and hears ------------------------------------
  for (const team of tell.over("b · team shapes", fixture.teams)) {
    const state = createFlowState({
      kits: [workforce()],
      folders: workforceFolders(workforceTree(manifests(team.workers))),
      fill: { [workforce.slots.workerFlows]: flows },
      stores: { default: { primary: inMemoryStores() } },
      logger: silentLogger,
      resolvePrincipal: (context: any) => {
        const user = context.request?.headers.get("x-user");
        return typeof user === "string" ? { userId: user, orgId: ORG_ID } : null;
      }
    } as never);
    try {
      const runtime = await state.getRuntime();
      const lead = team.workers.find((w) => w.id === team.lead)!;
      const { act, open } = actingAs(await state.getRouter(), USER_ID);
      const conversation = await open(lead.flow, { workerId: lead.id });
      const from = heard.length;
      for (const filing of tell.over(`b · ${team.name} · filings`, team.filings)) {
        await act(lead.flow, conversation, "respond", { message: `[file:${filing.for}] ${filing.goal} ${RUN_STAMP}` });
      }
      await untilIdle(runtime.stores);
      const ran = heard.slice(from);
      const requests = await runtime.stores.request.list({});
      for (const filing of team.filings) {
        const goal = `${filing.goal} ${RUN_STAMP}`;
        const filed = ran.find((h) => h.entry === "onMessageReceived" && h.worker === lead.id && h.message.includes(goal) && h.filed !== undefined);
        if (filed === undefined) {
          failures.push(`b:files · ${team.name}: ${lead.id}'s message turn filed no task for "${filing.goal}"`);
          continue;
        }
        const took = ran.filter((h) => h.entry === "onTaskReceived" && h.message.includes(goal));
        if (took.length !== 1 || took[0]!.worker !== filing.for) {
          failures.push(`b:takes · ${team.name}: "${filing.goal}" was taken by ${JSON.stringify(took.map((h) => h.worker))}, wanted ${filing.for} once`);
        }
        const settled = ran.filter((h) => h.entry === "onTaskSettled" && h.worker === lead.id && h.message.includes(filed.filed!));
        if (settled.length !== 1) {
          failures.push(`b:hears · ${team.name}: ${lead.id}'s onTaskSettled heard task ${filed.filed} end ${settled.length} times, wanted once`);
        }
      }
      const inConversation = (name: string) => requests.filter((r: any) => r.sessionId === conversation && r.actionName === name && r.status === "completed").length;
      if (inConversation("onTaskSettled") < team.filings.length) {
        failures.push(`b:hears · ${team.name}: ${inConversation("onTaskSettled")} completed onTaskSettled in the conversation, wanted ${team.filings.length}`);
      }
      const takenElsewhere = requests.filter((r: any) => r.actionName === "onTaskReceived" && r.status === "completed" && r.sessionId !== conversation).length;
      if (takenElsewhere !== team.filings.length) {
        failures.push(`b:takes · ${team.name}: ${takenElsewhere} completed onTaskReceived in task sessions, wanted ${team.filings.length}`);
      }
      evidence.push(`b · ${team.name}: ${team.filings.length} filed, taken on onTaskReceived, heard on onTaskSettled`);
    } finally {
      await state.dispose();
    }
  }

  // ---- c. a lead whose delegates take nothing is refused ----------------------
  let refusal: string | undefined;
  try {
    await installWorkers(workforceTree(manifests(fixture.noTaker.workers)), flows);
  } catch (error) {
    refusal = errorText(error);
  }
  const lead = fixture.noTaker.workers.find((w) => w.id === fixture.noTaker.lead)!;
  if (refusal === undefined) {
    failures.push(`c:refused · ${lead.id}, whose delegates take no task, registered`);
  } else {
    const missing = [`worker "${lead.id}"`, ...(lead.delegates ?? []).map((id) => `"${id}"`), "onTaskReceived"].filter((word) => !refusal!.includes(word));
    if (missing.length > 0) failures.push(`c:names · the refusal doesn't name ${missing.join(", ")}: ${refusal}`);
    else evidence.push(`c: ${lead.id} refused at registration, naming its delegates`);
  }
  return { failures, evidence: evidence.join("; ") };
});
