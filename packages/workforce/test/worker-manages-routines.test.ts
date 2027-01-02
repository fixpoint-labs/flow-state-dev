/**
 * `managesRoutines` on the roster: whether a worker holds the tool that saves a
 * routine, so a screen offers routines only where the worker can act on them.
 * Every worker on a flow whose turn carries the routines preset holds it, so the
 * flow decides, never the worker's own `tools:` line or `mixins:` picks.
 *
 * Real engine and HTTP router; nothing mocked.
 */
import { describe, expect, it } from "vitest";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { bootHost, FIXTURE, OTHER } from "./worker-model-harness";
import { defineAgentWorkerFlow } from "../src/agent-worker-flow";
import { defineCoordinatorFlow } from "../src/coordinator/coordinator-flow";
import { createRoutinesMixin } from "../src/routines";
import { managesRoutines } from "../src/routines/manages-routines";
import { createWorkerInstallation } from "../src/workers/installation";

type Host = ReturnType<typeof bootHost>;
const answers = async (h: Host) => Object.fromEntries((await h.client("alice").roster()).map((entry) => [entry.id, entry.managesRoutines]));
const hire = async (h: Host, id: string, flow: string, settings: Record<string, unknown>) =>
  expect((await h.rosterAction("alice", "hire", { id, flow, settings })).error).toBeUndefined();

describe("whether a worker manages routines", () => {
  it("is its flow's: every worker on a flow that keeps routines, whatever its settings, and none on one that doesn't", async () => {
    const h = bootHost(createInMemoryStores());
    await hire(h, "fenced", FIXTURE, { tools: [] });
    await hire(h, "searches", FIXTURE, { tools: ["search"] });
    await hire(h, "plain", FIXTURE, {});
    await hire(h, "elsewhere", OTHER, { tools: ["saveRoutine"] });
    expect(await answers(h)).toEqual({ researcher: true, planner: false, fenced: true, searches: true, plain: true, elsewhere: false });
  });

  it("is marked on the kit's agent and coordinator flows when they carry the mixin, and not when its preset is off or it is absent", () => {
    const installation = createWorkerInstallation({});
    const routines = createRoutinesMixin(installation);
    expect(managesRoutines(defineAgentWorkerFlow({ installation, uses: [routines] }), {})).toBe(true);
    expect(managesRoutines(defineCoordinatorFlow({ installation, routeModel: "typesafe-ai/jev", agent: { uses: [routines] } }), {})).toBe(true);
    expect(managesRoutines(defineAgentWorkerFlow({ installation, uses: [routines.with({ tools: false })] }), {})).toBe(false);
    expect(managesRoutines(defineAgentWorkerFlow({ installation }), {})).toBe(false);
  });

  // A coordinator on a fixed policy hands every line to its delegates: the turn holding the tools never runs,
  // so the screen would offer routines it can't act on.
  it("is not a coordinator's that never runs its own turn, whatever its flow carries", () => {
    const installation = createWorkerInstallation({});
    const coordinator = defineCoordinatorFlow({ installation, routeModel: "typesafe-ai/jev", agent: { uses: [createRoutinesMixin(installation)] } });
    expect(managesRoutines(coordinator, { routing: "judgment" })).toBe(true);
    expect(managesRoutines(coordinator, { routing: "best-fit" })).toBe(true);
    expect(managesRoutines(coordinator, { routing: "round-robin" })).toBe(false);
    expect(managesRoutines(coordinator, { routing: "everyone" })).toBe(false);
    // The agent flow has no routing: a `routing` in its settings decides nothing.
    expect(managesRoutines(defineAgentWorkerFlow({ installation, uses: [createRoutinesMixin(installation)] }), { routing: "everyone" })).toBe(true);
  });
});
