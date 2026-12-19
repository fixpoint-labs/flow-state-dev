/**
 * A worker flow declares its three entry points (`onMessageReceived`,
 * `onTaskReceived`, `onTaskSettled`) beside its actions, and `workerFlow`
 * installs its task board: the board's actions, views and internal entries,
 * and the task entry. Nothing is spread by hand, so a flow can't hold half a
 * board. Its roles are read off what it declares, and a worker whose
 * delegates can't take what it files is refused when it registers.
 */
import { describe, expect, it } from "vitest";
import { defineFlow, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { WORKER_ENTRY_POINTS, workerFlow, type WorkerInstallation } from "../src/index";
import { builtInRolesOf } from "../src/worker-roles";
import { messageSessionOf } from "../src/messages/received-mark";
import { workerFlowProblems } from "../src/worker-flow-contract";
import { workerTaskEntry } from "../src/conversation-board/task-entry";
import { createWorkerInstallation } from "../src/workers/installation";
import { hireWorkforce } from "../src/workers/register";
import { workerConfigSchema } from "../src/worker-config";
import { workerMessagesResources } from "../src/messages/message-log";
import { errorText } from "@flow-state-dev/core/helpers";
import { hearsMessages } from "./conversation-board-harness";

const door = z.object({ message: z.string() });
const turn = handler({ name: "entry-points-turn", inputSchema: door, execute: () => "Noted." });
const respond = { inputSchema: door.strict(), block: turn, userMessage: (input: { message: string }) => input.message };

/** A definition on `installation`, with whatever `over` adds or declares. */
const definition = (installation: WorkerInstallation, flowName: string, over: Record<string, unknown> = {}) => ({
  kind: flowName,
  configSchema: workerConfigSchema(),
  session: installation.session(),
  resources: { ...installation.resources },
  actions: { respond },
  onMessageReceived: turn,
  ...over
});

type Section = { actions?: Record<string, unknown> };
type Built = { internal?: Section; task?: Section; actions?: Record<string, unknown> };

/** Build one `workerFlow` on a fresh installation: the defined flow, or the message it was refused with. */
function build(make: (installation: WorkerInstallation) => unknown, options: Parameters<typeof workerFlow>[1] = {}): Built | string {
  const installation = createWorkerInstallation();
  try {
    return workerFlow(make, options).build(installation) as Built;
  } catch (error) {
    return errorText(error);
  }
}

describe("a worker flow's entry points", () => {
  it("names the three entry points, in one exported list", () => {
    expect([...WORKER_ENTRY_POINTS]).toEqual(["onMessageReceived", "onTaskReceived", "onTaskSettled"]);
  });

  it("installs the task board and the task entry from a definition: a contributor and a manager, passing the role check", () => {
    const flow = build((i) => definition(i, "desk", { onTaskReceived: turn, onTaskSettled: turn })) as Built;
    expect(typeof flow).not.toBe("string");
    expect(Object.keys(flow.task?.actions ?? {})).toEqual(["onTaskReceived"]);
    for (const entry of ["dispatch", "onTaskSettled", "onMessageReceived"]) expect(Object.keys(flow.internal?.actions ?? {})).toContain(entry);
    expect(Object.keys(flow.actions ?? {})).toContain("respond");
    expect(builtInRolesOf(flow)).toEqual(["contributor", "manager"]);
    expect(workerFlowProblems("desk", flow, ["contributor", "manager"])).toEqual([]);
  });

  it("takes an entry `workerTaskEntry` built as its onTaskReceived, unwrapped", () => {
    const entry = workerTaskEntry({ name: "own-entry", turn });
    const flow = build((i) => definition(i, "desk", { onTaskReceived: entry })) as Built;
    // The app's entry, under its own name: not wrapped in a second entry the builder named.
    expect((flow.task?.actions?.onTaskReceived as { block: { name: string } }).block.name).toMatch(/^own-entry/);
  });

  it("is a manager only, with the board's onTaskSettled, when it declares no onTaskReceived and no onTaskSettled", () => {
    const flow = build((i) => definition(i, "lead")) as Built;
    expect(flow.task).toBeUndefined();
    expect(Object.keys(flow.internal?.actions ?? {})).toContain("onTaskSettled");
    expect(builtInRolesOf(flow)).toEqual(["manager"]);
    expect(workerFlowProblems("lead", flow, ["manager"])).toEqual([]);
  });

  // FIX-3318 D4: the recipient's flow picks where a tell by name lands, declared beside the entry that hears it.
  it("puts a definition's messageSession on the onMessageReceived it installs, so a tell by name lands where it picks", () => {
    const messageSession = () => ({});
    const flow = build((i) => definition(i, "desk", { messageSession })) as Built;
    expect(messageSessionOf(flow)).toBe(messageSession);
    expect(flow).not.toHaveProperty("messageSession");
  });

  it("refuses `roles` beside a definition: they are read from its entry points", () => {
    const refusal = build((i) => definition(i, "desk"), { roles: ["manager"] });
    expect(refusal).toContain('workerFlow "desk"');
    expect(refusal).toContain("`roles`");
  });

  it("refuses a misspelled entry point by name, listing the three, rather than leaving the flow without it", () => {
    for (const typo of ["onTaskSetled", "onTaskRecieved", "onMesageReceived"]) {
      const refusal = build((i) => definition(i, "desk", { [typo]: turn }));
      expect(refusal).toContain(`"${typo}"`);
      for (const entry of WORKER_ENTRY_POINTS) expect(refusal).toContain(`"${entry}"`);
    }
  });

  it("refuses an onTaskReceived under `task.actions` in a definition, which would leave its roles unread", () => {
    const refusal = build((i) => definition(i, "desk", { task: { actions: { onTaskReceived: workerTaskEntry({ name: "desk-task", turn }) } } }));
    expect(refusal).toContain('"onTaskReceived" in `task.actions`');
  });

  it("refuses a definition that declares a piece the task board installs, naming it", () => {
    const refusal = build((i) => definition(i, "desk", { internal: { actions: { dispatch: { inputSchema: z.object({}).strict(), block: turn } } } }));
    // Named by the flow it refuses, and by the section the piece is in.
    expect(refusal).toMatch(/^workerFlow "desk": its definition declares "dispatch" in `internal\.actions`, which the task board installs/);
  });

  it("builds a defined flow as it is, with no task board, its roles from `roles`", () => {
    const flow = build((i) =>
      defineFlow({
        kind: "plain",
        configSchema: workerConfigSchema(),
        session: i.session(),
        resources: { ...i.resources, ...workerMessagesResources },
        actions: { respond },
        internal: { actions: hearsMessages(i, "plain") }
      } as never)
    ) as Built;
    expect(Object.keys(flow.internal?.actions ?? {})).not.toContain("dispatch");
    expect(builtInRolesOf(flow)).toBeUndefined();
  });
});

describe("the task entry's old name", () => {
  it("is refused by name at hire, pointing at onTaskReceived", () => {
    const flow = defineFlow({
      kind: "old",
      configSchema: workerConfigSchema(),
      actions: { respond },
      task: { actions: { work: workerTaskEntry({ name: "old-task", turn }) } }
    } as never);
    const problems = workerFlowProblems("old", flow, ["contributor"]);
    expect(problems.some((problem) => problem.includes('"work"') && problem.includes('"onTaskReceived"'))).toBe(true);
  });
});

describe("a worker whose delegates take none of what it files", () => {
  /** An installation of `lead` (on `desk`, a manager) delegating to `helper` on `helperFlow`'s flow. */
  function hireWith(helperTakesTasks: boolean, delegates: unknown) {
    let flows: Record<string, unknown> = {};
    const made = createWorkerInstallation({
      standardWorkers: [
        { id: "core.lead", declared: { flow: "desk", ...(delegates === undefined ? {} : { delegates }) }, body: "Leads." },
        { id: "core.helper", declared: { flow: "helper" }, body: "Helps." }
      ],
      workerFlows: () => flows as never
    });
    const helper = workerFlow((i) => definition(i, "helper", helperTakesTasks ? { onTaskReceived: turn } : {}));
    flows = { desk: workerFlow((i) => definition(i, "desk")), helper };
    try {
      hireWorkforce(made);
      return "";
    } catch (error) {
      return errorText(error);
    }
  }

  it("is refused at registration, naming the worker, its delegates and what takes tasks", () => {
    const refusal = hireWith(false, ["core.helper"]);
    expect(refusal).toContain('worker "core.lead"');
    expect(refusal).toContain('"core.helper"');
    expect(refusal).toContain("onTaskReceived");
  });

  it("registers when one delegate takes tasks, and when it lists no delegates", () => {
    expect(hireWith(true, ["core.helper"])).toBe("");
    expect(hireWith(false, undefined)).toBe("");
  });
});
