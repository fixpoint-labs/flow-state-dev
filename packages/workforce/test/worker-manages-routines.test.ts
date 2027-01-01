/**
 * `managesRoutines` on the roster: whether a worker's own settings give it the
 * tool that saves a routine, so a screen offers routines only where the worker
 * can act on them.
 *
 * Real engine and HTTP router; nothing mocked.
 */
import { describe, expect, it } from "vitest";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { bootHost, FIXTURE, standardWorkers } from "./worker-model-harness";

type Host = ReturnType<typeof bootHost>;
const answers = async (h: Host) => Object.fromEntries((await h.client("alice").roster()).map((entry) => [entry.id, entry.managesRoutines]));
const hire = async (h: Host, id: string, settings: Record<string, unknown>) =>
  expect((await h.rosterAction("alice", "hire", { id, flow: FIXTURE, settings })).error).toBeUndefined();

describe("whether a worker manages routines", () => {
  it("is so by its `tools` line or its mixin pick, and a written line is the whole grant", async () => {
    const h = bootHost(createInMemoryStores());
    await hire(h, "named", { tools: ["saveRoutine"] });
    await hire(h, "reads", { tools: ["listRoutines"] });
    await hire(h, "picked", { mixins: { routines: ["tools"] } });
    await hire(h, "both", { tools: ["search"], mixins: { routines: ["tools"] } });
    await hire(h, "plain", {});
    expect(await answers(h)).toEqual({ researcher: true, planner: false, named: true, reads: false, picked: true, both: false, plain: false });
  });

  it("is the file's for a user's copy of a standard worker, also once the file drops the grant", async () => {
    const stores = createInMemoryStores();
    const before = bootHost(stores);
    expect((await before.rosterAction("alice", "edit", { id: "researcher", settingsPatch: { tone: "terse" } })).error).toBeUndefined();
    expect((await answers(before)).researcher).toBe(true);
    expect((await answers(bootHost(stores, { standard: standardWorkers({ researcherMixins: {} }) }))).researcher).toBe(false);
  });
});
