/**
 * Leg c on Shift Manager: its coder is the shared flow. The child goal
 * (`shift-manager/its-coder-is-the-shared-flow`) grades the Lab's own coder and
 * the readiness list; this leg grades what it leaves out. c1: a coder hired on
 * another harness runs on it through the same `coder` flow, whether a user or
 * the coordinator's model files the task. c3: Shift Manager's two modes, a
 * question answered in the answers host and an `implement` task committing on
 * its issue's branch.
 *
 * The DevTeam Lab is opened in this process (`openLab`) on a projects
 * workspace over a scratch bare repository, with two scripted harnesses,
 * `alpha` (its own coder's) and `beta`. The Shift Coordinator's judgment is
 * scripted: each message files the one task queued for it. No model.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FlowInstance, GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { inMemoryStores, runAction } from "@flow-state-dev/engine";
import { commitScriptedWork, harnessStub, type HarnessStub, type StubRun } from "@flow-state-dev/harness-manager";
import { CODER_FLOW } from "@flow-state-dev/harness-manager/kit";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { silentLogger } from "../../../lib/index.mts";
import { connect } from "../../../../packages/shift-manager/src/lib/connection.ts";
import { readyHarness } from "../../../../packages/shift-manager/teams/devteam/harness.mts";
import { LAB_ORG_ID, LAB_USERS, openLab, type Lab } from "../../../../packages/shift-manager/teams/devteam/host.mts";
import { createBareRemote } from "../../../../packages/shift-manager/teams/devteam/scratch-repo.mts";
import { serveLab, type ServedLab } from "../../../../packages/shift-manager/test/helpers/serve-lab.ts";
import type { Leg } from "../rows.mts";

const OWNER = LAB_USERS.owner;
const PROJECT = { visibility: "shared", id: "storefront" } as const;
const IDS = ["alpha", "beta"] as const;
const ENDED = ["done", "failed", "cancelled"];
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" }).trim();

/** The Shift Coordinator's judgment: a message holding a queued marker files that marker's task, once; every other step stops. */
function filings(queue: Record<string, Record<string, unknown>>): ModelResolver {
  const filed = new Set<string>();
  const judgment: GeneratorModel = {
    modelId: "goal/judgment",
    async generate() {
      throw new Error("the owned tool loop calls generateStep");
    },
    async generateStep(options: { messages?: unknown[] }) {
      const said = JSON.stringify(options.messages ?? []);
      const marker = Object.keys(queue).find((key) => !filed.has(key) && said.includes(key));
      if (marker === undefined) return { text: "Filed.", finishReason: "stop" };
      filed.add(marker);
      return { toolCalls: [{ toolCallId: `t-${marker}`, toolName: "createTask", args: queue[marker] }], finishReason: "tool-calls" };
    },
  };
  return Object.assign(
    (_id: string, block?: string) => {
      if (block?.startsWith("coordinator-judgment")) return judgment;
      throw new Error(`no model in this leg (asked for ${block ?? "a block"})`);
    },
    {
      resolveId: (id: string) => id,
      resolveEvaluationModel: () => ({
        specificationVersion: "v4",
        provider: "goal",
        modelId: "goal/route",
        supportedQuestionTypes: ["choice", "score", "boolean"],
        async doEvaluate() {
          throw new Error("no route in this leg");
        },
      }),
    },
  ) as unknown as ModelResolver;
}

async function act(lab: Lab, flow: string, sessionId: string, actionName: string, input: unknown) {
  const runtime = await lab.state.getRuntime();
  return (await runAction({
    orgId: LAB_ORG_ID,
    flow: runtime.registry.get(flow) as FlowInstance,
    actionName,
    input,
    userId: OWNER.userId,
    sessionId,
    stores: runtime.stores,
    runtimeConfig: runtime.runtimeConfig,
  } as never)) as { output?: any; error?: unknown };
}

export const legC: Leg = async ({ check, tell, evidence }) => {
  // What each run did in its checkout, read in the run: its branch, the commit it started on, the commit it left.
  const work: Array<{ harness: string; prompt: string; cwd: string; branch: string; before: string; after: string }> = [];
  const stubs: Record<string, HarnessStub> = Object.fromEntries(
    IDS.map((id) => [
      id,
      harnessStub({
        finalMessage: `ran on ${id}`,
        duringRun: async (run: StubRun) => {
          const before = git(run.cwd, "rev-parse", "HEAD");
          await commitScriptedWork(run);
          work.push({ harness: id, prompt: run.prompt, cwd: run.cwd, branch: git(run.cwd, "rev-parse", "--abbrev-ref", "HEAD"), before, after: git(run.cwd, "rev-parse", "HEAD") });
        },
      }),
    ]),
  );
  const remote = createBareRemote("closure-leg-c", { seed: { "README.md": "storefront\n" } });
  const root = mkdtempSync(join(tmpdir(), "closure-leg-c-"));
  const queue = {
    "[c1-default]": { goal: "c1-default: say which file renders the cart badge", assignee: "eng.coder", input: { project: PROJECT } },
    "[c1-model]": { goal: "c1-model: add a second line to the README", assignee: "beta-coder", input: { project: PROJECT } },
    "[c3-answer]": { goal: "c3-answer: why does the export skip archived rows?", assignee: "eng.coder", input: { project: PROJECT } },
    "[c3-implement]": { goal: "c3-implement: skip archived rows in the export", assignee: "eng.coder", input: { project: PROJECT, mode: "implement", issue: "ENG-142" } },
  };
  const lab = await openLab({
    modelResolver: filings(queue),
    stores: inMemoryStores(),
    harnesses: IDS.map((id) => readyHarness(stubs[id]!.slot, id)),
    coderHarness: "alpha",
    runTimeoutMs: 30_000,
    workspace: { root, remotes: { allow: ["file"] } },
    coderWorkerId: "eng.coder",
    inventory: true,
    logger: silentLogger,
    projects: [{ id: PROJECT.id, title: "Storefront", repository: remote.url }],
  });
  let served: ServedLab | undefined;
  try {
    const sessionId = `s-shift-coordinator-${globalThis.crypto.randomUUID()}`;
    const created = await lab.door("POST", "coordinator/sessions", { body: { userId: OWNER.userId, sessionId, state: { workerId: "shift-coordinator" } } });
    if (created.status !== 201) throw new Error(`setup: the coordinator's conversation was not created (${created.status})`);
    const tasks = async () => (Object.values(await lab.stored("sessions", "tasks/")) as Array<Record<string, any>>).filter((task) => task.filer?.sessionId === sessionId);
    /** The task whose goal starts `goal`, once it has ended. */
    const settled = async (goal: string) => {
      for (const until = Date.now() + 45_000; Date.now() < until; await new Promise((r) => setTimeout(r, 100))) {
        const task = (await tasks()).find((t) => String(t.goal).startsWith(goal));
        if (task !== undefined && ENDED.includes(task.status)) return task;
      }
      return (await tasks()).find((t) => String(t.goal).startsWith(goal));
    };
    const say = async (marker: string) => {
      const said = await act(lab, "coordinator", sessionId, "respond", { message: `${marker} please` });
      if (said.error !== undefined) throw new Error(`setup: the message ${marker} was refused: ${String(said.error)}`);
    };
    /** The run's session: the kit's `coder` flow, and the harness its `harness` read answers. */
    const coderRun = async (task: Record<string, any> | undefined) => {
      if (task?.run?.sessionId === undefined) return { flow: undefined, harness: undefined, error: "no run session" };
      const session = (await (await lab.state.getRuntime()).stores.session.get(task.run.sessionId)) as { flowKind?: string } | null;
      const read = await act(lab, CODER_FLOW, task.run.sessionId, "harness", {});
      return { flow: session?.flowKind, harness: read.output?.harness as string | undefined, error: read.error === undefined ? undefined : String(read.error).slice(0, 200) };
    };
    const ranFor = (goal: string) => work.filter((w) => w.prompt.includes(goal));

    // ── c1: the Lab's own coder, then a coder hired on beta and assigned a task by a user. ──
    await say("[c1-default]");
    const byDefault = await settled("c1-default");
    const defaultRun = await coderRun(byDefault);
    const defaultRan = tell.over("c1 · the default task's runs", ranFor("c1-default"));
    check("c1", byDefault?.status === "done" && defaultRan.length === 1 && defaultRan[0]!.harness === "alpha", `a task for eng.coder, which the Lab runs on alpha, runs on alpha only (${byDefault?.status}, ran ${defaultRan.map((w) => w.harness).join(",") || "nothing"})`);
    check("c1", defaultRun.flow === CODER_FLOW && defaultRun.harness === "alpha", `its run is a session of the kit's ${CODER_FLOW} flow whose harness read answers alpha (flow ${defaultRun.flow}, read ${defaultRun.harness ?? defaultRun.error})`);

    served = await serveLab(lab.state);
    const workforce = createWorkforceClient(connect({ userId: OWNER.userId, baseUrl: served.baseUrl, bearerToken: OWNER.bearer }));
    const hired = await workforce.hire({ id: "beta-coder", flow: CODER_FLOW, settings: { document: "teams/eng/feature-brief", harness: "beta" } });
    // The user brings the new coder onto the conversation's team, then assigns it a task from the board.
    await workforce.addDelegate(sessionId, hired.id, "Takes the README changes.");
    const assigned = await act(lab, "coordinator", sessionId, "createTask_tasks", { goal: "c1-hired: add a line to the README", assignee: hired.id, input: { project: PROJECT } });
    if (assigned.output?.ok !== true) throw new Error(`setup: the task for the coder hired on beta was refused: ${JSON.stringify(assigned.output ?? String(assigned.error)).slice(0, 300)}`);
    await say("[c1-model]");
    for (const [goal, filer] of [["c1-hired", "a user"], ["c1-model", "the coordinator's model"]] as const) {
      const task = await settled(goal);
      const run = await coderRun(task);
      const ran = tell.over(`c1 · ${goal}'s runs`, ranFor(goal));
      check("c1", task?.status === "done" && ran.length === 1 && ran[0]!.harness === "beta", `a task ${filer} files for a coder hired on beta runs on beta only (${task?.status}, ran ${ran.map((w) => w.harness).join(",") || "nothing"})`);
      check("c1", run.flow === CODER_FLOW && run.harness === "beta", `through the same ${CODER_FLOW} flow, its harness read answering beta (flow ${run.flow}, read ${run.harness ?? run.error})`);
    }
    evidence.push(`c1 eng.coder ran ${defaultRan.map((w) => w.harness).join(",")} in ${defaultRun.flow}; hired coder ${hired.id} ran ${ranFor("c1-hired").map((w) => w.harness).join(",")}`);

    // ── c3: the two modes. A question runs as an answer in the answers host; an implement task commits on its issue's branch. ──
    await say("[c3-answer]");
    const answered = await settled("c3-answer");
    const answerRan = tell.over("c3 · the question's runs", ranFor("c3-answer"));
    check("c3", answered?.status === "done" && answerRan.length === 1 && answerRan[0]!.cwd.startsWith(join(root, "answers")), `a question filed with no mode runs as an answer, in the answers host (${answered?.status}, in ${answerRan[0]?.cwd})`);
    await say("[c3-implement]");
    const implemented = await settled("c3-implement");
    const implementRan = tell.over("c3 · the implement task's runs", ranFor("c3-implement"));
    const run = implementRan[0];
    check(
      "c3",
      implemented?.status === "done" && implementRan.length === 1 && run!.after !== run!.before && /eng-142/i.test(run!.branch) && !run!.cwd.startsWith(join(root, "answers")),
      `an implement task on ENG-142 leaves a commit its base lacks, on the issue's branch, outside the answers host (${implemented?.status}, branch ${run?.branch}, ${run?.before.slice(0, 8)} → ${run?.after.slice(0, 8)}, in ${run?.cwd})`,
    );
    evidence.push(`c3 answer in ${answerRan[0]?.cwd.slice(root.length)}; implement on ${run?.branch}`);
  } finally {
    await served?.handle.close();
    await lab.dispose();
  }
};
