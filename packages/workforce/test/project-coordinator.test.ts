/**
 * A user's project coordinator (FIX-1793 S5, BR-21 to BR-23): one session
 * per user per project, of the standard coordinator worker the installation
 * names, linked to its project when it is created, which its `readProject`
 * tool reads.
 *
 * On the real engine and the real HTTP router, as users of two organizations
 * named by verified headers.
 */
import { createClient } from "@flow-state-dev/client";
import { describe, expect, it } from "vitest";
import { mockGenerator, type MockGeneratorInstance } from "@flow-state-dev/testing";
import { createWorkforceClient, workerSessionsViewRef } from "../src/browser";
import { COORDINATOR_FLOW, defineCoordinatorFlow } from "../src/index";
import { defineProjectBlocks, projectCoordinatorTools } from "@flow-state-dev/projects";
import type { WorkerManifest } from "../src/manifest";
import { bootProjectsHost, OTHER_ORG } from "./projects-harness";

const apollo = { visibility: "shared" as const, id: "apollo" };
const notes = { visibility: "private" as const, id: "notes" };
const PROJECT_COORDINATOR = "project-coordinator";

/** The standard workers: the project coordinator the installation names, and another coordinator. */
const standardWorkers: WorkerManifest[] = [
  {
    id: PROJECT_COORDINATOR,
    declared: { flow: "coordinator", routing: "judgment", description: "Talks to you about one project.", tools: ["readProject"] },
    body: "Answer from the project.",
    skills: []
  },
  { id: "chief", declared: { flow: "coordinator", description: "Your one point of contact." }, body: "", skills: [] }
];

async function boot(options: { judgment?: MockGeneratorInstance } = {}) {
  const projects = defineProjectBlocks();
  const h = await bootProjectsHost({
    standardWorkers,
    projectCoordinator: PROJECT_COORDINATOR,
    lab: () => ({ ...projects.actions }),
    flows: (installation) => ({
      [COORDINATOR_FLOW]: defineCoordinatorFlow({ installation, routeModel: "typesafe-ai/jev", agent: { catalog: { ...projectCoordinatorTools } } })
    }),
    models: { generators: { "coordinator-judgment": options.judgment ?? mockGenerator({ script: [] }) } }
  });
  const lab = (user: string, org?: string) => h.openSession(user, "lab", undefined, org);
  const client = (user: string, org?: string) => createWorkforceClient(createClient({ userId: user, fetcher: h.fetcherFor(user, org) }));
  /** `user`'s conversations with `worker`: the worker sessions view (FIX-2725). */
  const workerSessions = async (user: string, worker: string, org?: string) =>
    (await createClient({ userId: user, fetcher: h.fetcherFor(user, org) }).view(workerSessionsViewRef(), { worker })).value;
  await h.ok("alice", "lab", await lab("alice"), "createProject", { id: "apollo", title: "Apollo", brief: "PERIWINKLE-7319", members: ["bob"] });
  await h.ok("alice", "lab", await lab("alice"), "createProject", { id: "notes", title: "My notes", visibility: "private" });
  /** `user`'s project coordinator for `project`, created the first time. */
  const coordinator = async (user: string, project = apollo, org?: string) =>
    (await client(user, org).ensureWorkerSession({ worker: PROJECT_COORDINATOR, projectId: project })).id;
  /** Every request in the store, once none is still running. */
  const settled = async () => {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const all = await h.runtime.stores.request.list({});
      if (!all.some((request: { status: string }) => request.status === "in_progress")) return all;
      if (Date.now() > deadline) throw new Error("a request never finished");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  return { ...h, lab, client, workerSessions, coordinator, settled };
}

describe("a user's project coordinator (BR-21, BR-22, BR-23)", () => {
  it("is her own session of the named coordinator, linked to the project when it is created, and found after (BR-21)", async () => {
    const h = await boot();
    const first = await h.coordinator("alice");
    expect(await h.coordinator("alice")).toBe(first);
    const record = await h.sessionRecord(first);
    expect(record).toMatchObject({ userId: "alice", flowKind: COORDINATOR_FLOW });
    expect(record!.state).toMatchObject({ workerId: PROJECT_COORDINATOR, projectId: "shared/apollo" });
    // One per project: her private project has its own.
    const mine = await h.coordinator("alice", notes);
    expect(mine).not.toBe(first);
    expect((await h.sessionRecord(mine))!.state).toMatchObject({ projectId: "private/notes" });
    expect(await h.client("alice").findWorkerSession({ worker: PROJECT_COORDINATOR, projectId: apollo })).toMatchObject({ id: first });
  });

  it("is Bob's own for Bob, and he never reaches Alice's (BR-22)", async () => {
    const h = await boot();
    const hers = await h.coordinator("alice");
    const his = await h.coordinator("bob");
    expect(his).not.toBe(hers);
    expect((await h.sessionRecord(his))!.userId).toBe("bob");
    const reached = await h.act("bob", COORDINATOR_FLOW, hers, "respond", { message: "what's going on?" });
    expect(reached.settled).not.toBe("completed");
    expect(reached.http).toBeGreaterThanOrEqual(400);
  });

  it("refuses a create naming a project its user can't read, a worker other than the named one, or an id of its own (BR-23)", async () => {
    const h = await boot();
    /** What a refused ensure answered: its status and its body. */
    const refusedWith = async (attempt: Promise<unknown>) => {
      try {
        await attempt;
      } catch (error) {
        const failed = error as { status?: number; body?: unknown };
        return { status: failed.status, body: JSON.stringify(failed.body ?? "") };
      }
      throw new Error("expected the create to be refused");
    };
    // Alice's private project is not Bob's to reach.
    const bobs = await refusedWith(h.client("bob").ensureWorkerSession({ worker: PROJECT_COORDINATOR, projectId: notes }));
    expect(bobs).toMatchObject({ status: 404, body: expect.stringContaining('no private project \\"notes\\"') });
    // A project nobody made.
    const nope = await refusedWith(
      h.client("alice").ensureWorkerSession({ worker: PROJECT_COORDINATOR, projectId: { visibility: "shared", id: "nope" } })
    );
    expect(nope).toMatchObject({ status: 404, body: expect.stringContaining("nope") });
    // Apollo is acme's, not the second organization's.
    const elsewhere = await refusedWith(
      h.client("alice", OTHER_ORG).ensureWorkerSession({ worker: PROJECT_COORDINATOR, projectId: apollo })
    );
    expect(elsewhere).toMatchObject({ status: 404, body: expect.stringContaining("apollo") });
    // Another coordinator can't carry the link.
    const chief = await refusedWith(h.client("alice").ensureWorkerSession({ worker: "chief", projectId: apollo }));
    expect(chief.body).toContain(PROJECT_COORDINATOR);
    // Nor can a session created at an id of the caller's choosing.
    const byHand = await h.tryOpenSession("alice", COORDINATOR_FLOW, { workerId: PROJECT_COORDINATOR, projectId: "shared/apollo" });
    expect(byHand.status).toBe(400);
    expect(JSON.stringify(byHand.json)).toContain("one session per user per project");
    expect(await h.sessionsWith("projectId", "shared/nope")).toEqual([]);
    expect((await h.sessionsWith("projectId", "shared/apollo")).length).toBe(0);
  });

  it("no-project-session · is not one of her conversations with the coordinator: she reaches it through its project (FIX-2158)", async () => {
    const h = await boot();
    const project = await h.coordinator("alice");
    const app = h.client("alice");
    // Listed before her default conversation exists: the project session is top-level and names the worker.
    expect(await h.workerSessions("alice", PROJECT_COORDINATOR)).toEqual([]);
    const main = await app.ensureWorkerSession({ worker: PROJECT_COORDINATOR });
    const listed = await h.workerSessions("alice", PROJECT_COORDINATOR);
    expect(listed.map((entry) => [entry.id, entry.isDefault])).toEqual([[main.id, true]]);
    expect(listed.map((entry) => entry.id)).not.toContain(project);
  });

  it("not-crowded-out · lists her conversation behind more than 100 newer project sessions, which share the worker's id", async () => {
    // The list reads sessions newest first and then leaves out project
    // sessions: read once, 100 newer ones would leave her nothing.
    const h = await boot();
    const main = await h.client("alice").ensureWorkerSession({ worker: PROJECT_COORDINATOR });
    for (let at = 0; at < 101; at += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1));
      await h.ok("alice", "lab", await h.lab("alice"), "createProject", { id: `p${at}`, title: `P${at}`, visibility: "private" });
      await h.coordinator("alice", { visibility: "private", id: `p${at}` });
    }
    const listed = await h.workerSessions("alice", PROJECT_COORDINATOR);
    expect(listed.map((entry) => [entry.id, entry.isDefault])).toEqual([[main.id, true]]);
  }, 120_000);

  it("reads the project it is linked to with its readProject tool, from the row, never from memory", async () => {
    const judgment = mockGenerator({
      script: [{ toolCalls: [{ toolCallId: "c0", toolName: "readProject", args: {} }] }, { text: "Apollo is PERIWINKLE-7319." }]
    });
    const h = await boot({ judgment });
    const id = await h.coordinator("alice");
    await h.act("alice", COORDINATOR_FLOW, id, "respond", { message: "What is Apollo?" });
    await h.settled();
    const requests = await h.runtime.stores.request.list({ sessionId: id, withItems: true });
    const read = requests
      .flatMap((request: unknown) => (request as { items?: any[] }).items ?? [])
      .find((item) => item.type === "tool_output" && item.blockName === "readProject");
    // The brief is only on the row, so it reached the turn through the tool.
    expect(read?.output).toMatchObject({ visibility: "shared", project: { id: "apollo", brief: "PERIWINKLE-7319" } });
  });
});
