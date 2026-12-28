// FIX-3349.
/**
 * `userSession`: how apps offer a worker to its user by default. One answer per
 * worker on the roster (its flow's, else its own, else `as-needed`), and no
 * session or message is ever refused by it.
 *
 * Real engine and HTTP router; nothing mocked.
 */
import { describe, expect, it } from "vitest";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { bootHost, FIXTURE, messageOf, OTHER, standardWorkers } from "./worker-model-harness";

/** The harness's standard workers, `researcher` saying `value`. */
const saying = (value: string) =>
  standardWorkers().map((worker) => (worker.id === "researcher" ? { ...worker, declared: { ...worker.declared, userSession: value } } : worker));

type Host = ReturnType<typeof bootHost>;
const answers = async (h: Host) => Object.fromEntries((await h.client("alice").roster()).map((entry) => [entry.id, entry.userSession]));

describe("what the roster says", () => {
  it("is the worker's own value, for a file and for a hire, and `as-needed` for one that says nothing", async () => {
    const h = bootHost(createInMemoryStores(), { standard: saying("none") });
    expect((await h.rosterAction("alice", "hire", { id: "lead", flow: FIXTURE, settings: { userSession: "ongoing" } })).error).toBeUndefined();
    expect((await h.rosterAction("alice", "hire", { id: "quiet", flow: FIXTURE })).error).toBeUndefined();
    expect(await answers(h)).toEqual({ researcher: "none", planner: "as-needed", lead: "ongoing", quiet: "as-needed" });
  });

  it("is `none` for a worker whose flow answers only inside a task, though it says nothing", async () => {
    const h = bootHost(createInMemoryStores(), { taskSessionsOnly: true });
    expect(await answers(h)).toEqual({ researcher: "as-needed", planner: "none" });
  });

  it("follows the user's edit of a standard worker, and its file again once the edit is taken back", async () => {
    const h = bootHost(createInMemoryStores(), { standard: saying("none") });
    expect((await h.rosterAction("alice", "edit", { id: "researcher", settingsPatch: { userSession: "ongoing" } })).error).toBeUndefined();
    expect((await answers(h)).researcher).toBe("ongoing");
    await h.rosterAction("alice", "reset", { id: "researcher" });
    expect((await answers(h)).researcher).toBe("none");
  });

  it("is the file's for a copy that names none: one saved before the file said it", async () => {
    const stores = createInMemoryStores();
    const before = bootHost(stores);
    expect((await before.rosterAction("alice", "edit", { id: "researcher", settingsPatch: { tone: "terse" } })).error).toBeUndefined();
    expect((await answers(bootHost(stores, { standard: saying("none") }))).researcher).toBe("none");
  });

  it("is a hire's own, not that of a standard worker that later takes its id", async () => {
    const stores = createInMemoryStores();
    const before = bootHost(stores, { standard: saying("none").filter((worker) => worker.id !== "researcher") });
    expect((await before.rosterAction("alice", "hire", { id: "researcher", flow: FIXTURE })).error).toBeUndefined();
    expect((await answers(bootHost(stores, { standard: saying("none") }))).researcher).toBe("as-needed");
  });
});

describe("a value that can't stand", () => {
  it("is refused by name at hire: one that isn't a value, and one a task-only flow could never keep", async () => {
    const h = bootHost(createInMemoryStores(), { taskSessionsOnly: true });
    expect(messageOf((await h.rosterAction("alice", "hire", { id: "a", flow: FIXTURE, settings: { userSession: "one" } })).error)).toContain("userSession");
    const refused = messageOf((await h.rosterAction("alice", "hire", { id: "b", flow: OTHER, settings: { userSession: "as-needed" } })).error);
    expect(refused).toContain("userSession");
    expect(refused).toContain("only inside a task");
    // `none` is what such a worker is, so it may say so.
    expect((await h.rosterAction("alice", "hire", { id: "c", flow: OTHER, settings: { userSession: "none" } })).error).toBeUndefined();
  });

  it("is refused at start for a file's worker", () => {
    const planner = standardWorkers().map((worker) => (worker.id === "planner" ? { ...worker, declared: { ...worker.declared, userSession: "ongoing" } } : worker));
    const problems = bootHost(createInMemoryStores(), { standard: planner, taskSessionsOnly: true }).installation.standardWorkerProblems();
    expect(problems.join("\n")).toMatch(/worker "planner".*userSession.*only inside a task/);
  });
});

it("refuses no session and no message: a second session with each worker opens, and is answered", async () => {
  for (const value of ["ongoing", "as-needed", "none"]) {
    const h = bootHost(createInMemoryStores(), { standard: saying(value) });
    for (const session of ["first", "second"]) {
      const opened = await h.create("alice", FIXTURE, { sessionId: `${value}-${session}`, state: { workerId: "researcher" } });
      expect(opened.status, `${value} ${session}`).toBe(201);
    }
    const answer = await h.turn("alice", `${value}-second`);
    expect(answer, value).toMatchObject({ output: { worker: "researcher" } });
  }
});
