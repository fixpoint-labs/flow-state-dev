/**
 * Which harness each of the Lab's coders runs on, on the real Lab.
 *
 * Asked to "hire Cursor, a new engineer that runs on the Cursor harness", the
 * Shift Coordinator hires a worker on the one `coder` flow with
 * `settings: { harness: "cursor" }`. The hire must land, the user's roster
 * must say which harness the worker runs, and its tasks must run there
 * whatever the Lab started with: a coder runs the one harness it names, and
 * nothing on a task changes it. The Lab's own coder and reviewer name the one
 * it started with. A coder naming none, or one the Lab doesn't run, is
 * refused at hire, naming the ones it does.
 *
 * Each harness here is a stub that answers with its own name, so which one
 * ran a task is read off the task's answer and each stub's own run log. The
 * Shift Coordinator's judgment is scripted, one tool call per step.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { FlowInstance, GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { inMemoryStores, runAction } from "@flow-state-dev/engine";
import { harnessStub, type HarnessStub } from "@flow-state-dev/harness-manager";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { LIST_TASKS_ACTION } from "../src/lib/conversation-tasks";
import { connect } from "../src/lib/connection";
import { LAB_ORG_ID, LAB_USERS, openLab, type Lab } from "../teams/devteam/host.mts";
import { approveHires } from "./helpers/approve-hires";
import { createBareRemote } from "../teams/devteam/scratch-repo.mts";
import { eventually, serveLab, type ServedLab } from "./helpers/serve-lab";
import { readyHarness } from "../teams/devteam/harness.mts";

const OWNER = LAB_USERS.owner;
const STOREFRONT = { visibility: "shared", id: "storefront" } as const;
const BRIEF = { document: "teams/eng/feature-brief" };
/** The harness the DevTeam profile starts with, and the ones a coder may name beside it. */
const STARTED = "stub";
const NAMED = ["claude-code", "codex", "cursor"] as const;

let opened: Lab | undefined;
let served: ServedLab | undefined;
afterEach(async () => {
  await served?.handle.close();
  served = undefined;
  await opened?.dispose();
  opened = undefined;
});

type ToolCall = { toolName: string; args: Record<string, unknown> };
/** Ends the turn it falls in, so the calls after it run in the next turn. */
const END_TURN = null;

/** The Shift Coordinator's judgment, one call per step; every tool output it was handed, in order. */
function scripted(calls: Array<ToolCall | typeof END_TURN>, outputs: unknown[]): ModelResolver {
  let step = 0;
  const judgment: GeneratorModel = {
    modelId: "test/judgment",
    async generate() {
      throw new Error("the owned tool loop calls generateStep");
    },
    async generateStep(options: { messages?: unknown[] }) {
      outputs.push(JSON.stringify(options.messages ?? []));
      const call = calls[step];
      step += 1;
      if (call === undefined || call === END_TURN) return { text: "Done.", finishReason: "stop" };
      return { toolCalls: [{ toolCallId: `t${step}`, ...call }], finishReason: "tool-calls" };
    },
  };
  return Object.assign(
    (_id: string, block?: string) => {
      if (block?.startsWith("coordinator-judgment")) return judgment;
      throw new Error(`no model in this test (asked for ${block ?? "a block"})`);
    },
    {
      resolveId: (id: string) => id,
      // Best fit's route: no pick, so the Shift Coordinator's judgment takes each message.
      resolveEvaluationModel: () => ({
        specificationVersion: "v4",
        provider: "test",
        modelId: "test/route",
        supportedQuestionTypes: ["choice", "score", "boolean"],
        async doEvaluate() {
          throw new Error("no route in this test");
        },
      }),
    },
  ) as unknown as ModelResolver;
}

/** A stub that answers with the harness it stands in for. */
const answering = (name: string) => harnessStub({ finalMessage: `ran on ${name}` });

/** A Lab started with `coderHarness`, running every stub under its name. */
async function open(model: ModelResolver, stubs: Record<string, HarnessStub>, coderHarness: string = STARTED) {
  const remote = createBareRemote("hire-harness", { seed: { "README.md": "storefront\n" } });
  opened = await openLab({
    modelResolver: model,
    stores: inMemoryStores(),
    harnesses: [STARTED, ...NAMED].map((name) => readyHarness(stubs[name]!.slot, name)),
    coderHarness,
    runTimeoutMs: 30_000,
    workspace: { root: mkdtempSync(join(tmpdir(), "devteam-hire-harness-")), remotes: { allow: ["file"] } },
    coderWorkerId: "eng.coder",
    inventory: true,
    projects: [{ id: STOREFRONT.id, title: "Storefront", repository: remote.url }],
  });
  served = await serveLab(opened.state);
  const workforce = createWorkforceClient(connect({ userId: OWNER.userId, baseUrl: served.baseUrl, bearerToken: OWNER.bearer }));
  return { lab: opened, workforce };
}

async function act(lab: Lab, sessionId: string, actionName: string, input: unknown) {
  const runtime = await lab.state.getRuntime();
  const result = (await runAction({
    orgId: LAB_ORG_ID,
    flow: runtime.registry.get("coordinator") as FlowInstance,
    actionName,
    input,
    userId: OWNER.userId,
    sessionId,
    stores: runtime.stores,
    runtimeConfig: runtime.runtimeConfig,
  } as never)) as { output?: any; error?: unknown; requestId?: string };
  // The user says yes to each hire the turn asks for; what the test follows is what the hire leads to.
  await approveHires(lab, result.requestId);
  return result;
}

/** A conversation with the Shift Coordinator, opened as the app opens one. */
async function conversation(lab: Lab): Promise<string> {
  const sessionId = `s-shift-coordinator-${globalThis.crypto.randomUUID()}`;
  const created = await lab.door("POST", "coordinator/sessions", {
    body: { userId: OWNER.userId, sessionId, state: { workerId: "shift-coordinator" } },
  });
  expect(created.status).toBe(201);
  return sessionId;
}

/** Wait for the conversation's only task to settle, and return its stored row, output and all. */
async function settled(lab: Lab, sessionId: string): Promise<Record<string, any>> {
  const listed = await eventually(async () => {
    const tasks = ((await act(lab, sessionId, LIST_TASKS_ACTION, {})).output?.tasks ?? []) as Array<Record<string, any>>;
    return ["done", "failed", "cancelled"].includes(tasks[0]?.status) ? tasks[0] : undefined;
  }, "the task to settle", 30_000);
  return (Object.values(await lab.stored("sessions", "tasks/")) as Array<Record<string, any>>).find((row) => row.id === listed.id)!;
}

const everyStub = () => Object.fromEntries([STARTED, ...NAMED].map((name) => [name, answering(name)]));

/** The task ran, on `name` alone. */
function expectRanOn(name: string, task: Record<string, any>, stubs: Record<string, HarnessStub>) {
  expect(task.status, JSON.stringify(task.lastError ?? task.error ?? null)).toBe("done");
  expect(task.output?.answer).toBe(`ran on ${name}`);
  expect(Object.entries(stubs).filter(([, stub]) => stub.runs.length > 0).map(([ran]) => ran)).toEqual([name]);
}

const cartBadge = (assignee: string): ToolCall => ({
  toolName: "createTask",
  args: { goal: "Which file renders the cart badge?", assignee, input: { project: STOREFRONT } },
});

describe("the harness each coder runs on", () => {
  for (const name of NAMED) {
    it(`hires a worker on ${name} and runs its task there, in a Lab started with another`, async () => {
      const stubs = everyStub();
      const outputs: unknown[] = [];
      const worker = `${name.replace("-", "")}-engineer`;
      const { lab, workforce } = await open(
        scripted(
          [
            { toolName: "hire", args: { id: worker, flow: "coder", description: `An engineer on ${name}.`, settings: { ...BRIEF, harness: name } } },
            { toolName: "addDelegate", args: { worker } },
            END_TURN,
            cartBadge(worker),
          ],
          outputs,
        ),
        stubs,
      );

      const id = await conversation(lab);
      expect((await act(lab, id, "respond", { message: `Hire ${name}, a new engineer that runs on the ${name} harness` })).error).toBeUndefined();
      const entry = (await workforce.roster()).find((e) => e.id === worker);
      expect(entry, `the hire's tool output: ${outputs.at(-1)}`).toMatchObject({ flow: "coder", standard: false, settings: { harness: name } });

      expect((await act(lab, id, "respond", { message: `have ${worker} find the cart badge` })).error).toBeUndefined();
      const task = await settled(lab, id);
      expect(task.assignee).toBe(worker);
      expectRanOn(name, task, stubs);
    }, 120_000);
  }

  it("runs the Lab's own coder and reviewer on the harness it started with", async () => {
    const stubs = everyStub();
    const { lab, workforce } = await open(scripted([cartBadge("eng.coder")], []), stubs, "codex");
    const roster = await workforce.roster();
    for (const worker of ["eng.coder", "eng.reviewer"]) {
      expect(roster.find((e) => e.id === worker)?.settings, worker).toMatchObject({ harness: "codex" });
    }
    const id = await conversation(lab);
    expect((await act(lab, id, "respond", { message: "have the coder find the cart badge" })).error).toBeUndefined();
    expectRanOn("codex", await settled(lab, id), stubs);
  }, 120_000);

  it("runs the Lab's coder on the harness its user moved it to", async () => {
    const stubs = everyStub();
    const { lab, workforce } = await open(scripted([cartBadge("eng.coder")], []), stubs);
    await workforce.edit({ id: "eng.coder", settingsPatch: { harness: "cursor" } });
    const id = await conversation(lab);
    expect((await act(lab, id, "respond", { message: "have the coder find the cart badge" })).error).toBeUndefined();
    expectRanOn("cursor", await settled(lab, id), stubs);
  }, 120_000);

  it("runs a task its user files from the board on the assigned coder's harness", async () => {
    const stubs = everyStub();
    const { lab, workforce } = await open(scripted([], []), stubs);
    await workforce.hire({ id: "cursor-engineer", flow: "coder", description: "An engineer on cursor.", settings: { ...BRIEF, harness: "cursor" } });
    const id = await conversation(lab);
    await workforce.addDelegate(id, "cursor-engineer", "Takes the cart work.");
    const filed = await act(lab, id, "createTask_tasks", cartBadge("cursor-engineer").args);
    expect(filed.output, JSON.stringify(filed.output ?? String(filed.error))).toMatchObject({ ok: true });
    expectRanOn("cursor", await settled(lab, id), stubs);
  }, 120_000);

  it("refuses to hire a coder that names no harness, naming the ones the Lab runs", async () => {
    const { workforce } = await open(scripted([], []), everyStub());
    await expect(workforce.hire({ id: "plain-engineer", flow: "coder", description: "An engineer.", settings: BRIEF })).rejects.toThrow(
      /"harness": name the coding agent this worker runs in `harness:`, one of stub, claude-code, codex, cursor/,
    );
    expect((await workforce.roster()).some((e) => e.id === "plain-engineer")).toBe(false);
  }, 60_000);

  it("refuses a harness the Lab doesn't run, naming the ones it does, and writes nothing", async () => {
    const { workforce } = await open(scripted([], []), everyStub());
    // The kit's own refusal: exactly the ids the coder runs on, which are the readiness view's rows.
    await expect(
      workforce.hire({ id: "windsurf", flow: "coder", settings: { ...BRIEF, harness: "windsurf" } }),
    ).rejects.toThrow(/"harness": Invalid enum value. Expected 'stub' \| 'claude-code' \| 'codex' \| 'cursor', received 'windsurf'/);
    expect((await workforce.roster()).some((e) => e.id === "windsurf")).toBe(false);
  }, 60_000);
});
