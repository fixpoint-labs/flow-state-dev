/**
 * Holding a worker (FIX-1788 S3, S4, S9; V3, V8): hire, fork, edit and fire
 * are writes to the user's own roster, checked before they are made. A
 * standard worker's file is never written: an edit makes the user's own copy
 * of it under the same id, and reset deletes the copy.
 *
 * Real engine. Each leg reads what a caller gets back, what a turn runs as, or
 * what a second host sees, never a stored key.
 */
import { describe, expect, it } from "vitest";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { bootHost, FIXTURE, messageOf, OTHER, skill, standardWorkers } from "./worker-model-harness";
import type { InitialSkill } from "@flow-state-dev/core/types";
import type { WorkerManifest } from "../src/manifest";

function host(options: Parameters<typeof bootHost>[1] = {}) {
  const stores = createInMemoryStores();
  return { stores, ...bootHost(stores, options) };
}

describe("hiring a worker", () => {
  it("BR-1 · writes one row in the user's scope and registers nothing; another host runs it on its next turn", async () => {
    const h = host();
    const registered = h.registry.list().length;
    expect((await h.rosterAction("alice", "hire", { id: "scribe", flow: FIXTURE, settings: { tone: "terse" } })).error).toBeUndefined();
    expect(h.registry.list().length).toBe(registered);

    const second = bootHost(h.stores);
    const session = await second.client("alice").ensureWorkerSession({ worker: "scribe" });
    expect((await second.turn("alice", session.id)).output).toMatchObject({ worker: "scribe", tone: "terse" });
  });

  // A host whose flow no longer declares a setting a stored row carries: the run refuses it in one sentence.
  it("refuses to run a stored worker whose setting the flow no longer declares, ending on one full stop", async () => {
    const h = host();
    expect((await h.rosterAction("alice", "hire", { id: "scribe", flow: FIXTURE, settings: { tone: "terse" } })).error).toBeUndefined();

    const older = bootHost(h.stores, { withoutTone: true });
    const session = await older.client("alice").ensureWorkerSession({ worker: "scribe" });
    const turn = await older.turn("alice", session.id);
    const message = messageOf(turn.error);
    expect(message).toMatch(/"tone" is not a declared setting/);
    expect(message).not.toMatch(/\.\./);
    expect(message).toMatch(/[^.]\.$/);
  });

  // BR-3.
  it("refuses a hire, fork or fire onto a standard worker, naming it and suggesting a fork", async () => {
    const h = host();
    for (const [verb, input] of [
      ["hire", { id: "researcher", flow: FIXTURE }],
      ["fork", { from: "planner", id: "researcher" }],
      ["fire", { id: "researcher" }]
    ] as const) {
      const result = await h.rosterAction("alice", verb, input);
      expect(messageOf(result.error), verb).toContain('"researcher" is a standard worker');
      expect(messageOf(result.error), verb).toContain("Fork it");
    }
    const session = await h.create("alice", FIXTURE, { state: { workerId: "researcher" } });
    expect((await h.turn("alice", session.body.session!.id)).output).toMatchObject({ instructions: "Research carefully." });
  });

  it("BR-4 · refuses an id already on the user's roster, and doesn't consult another user's", async () => {
    const h = host();
    expect((await h.rosterAction("bob", "hire", { id: "scribe", flow: FIXTURE })).error).toBeUndefined();
    expect((await h.rosterAction("alice", "hire", { id: "scribe", flow: FIXTURE })).error).toBeUndefined();
    const again = await h.rosterAction("alice", "hire", { id: "scribe", flow: OTHER });
    expect(messageOf(again.error)).toContain('"scribe" is already on your roster');
  });

  it("BR-5 · two users' workers under one id are two workers, and neither sees the other's", async () => {
    const h = host();
    await h.rosterAction("alice", "hire", { id: "scribe", flow: FIXTURE, instructions: "Alice's." });
    await h.rosterAction("bob", "hire", { id: "scribe", flow: OTHER, instructions: "Bob's." });
    const alices = (await h.client("alice").roster()).filter((entry) => !entry.standard);
    const bobs = (await h.client("bob").roster()).filter((entry) => !entry.standard);
    expect(alices).toEqual([{ id: "scribe", flow: FIXTURE, standard: false, description: null, forkedFrom: null, edited: false, name: null, teamName: null, settings: {} }]);
    expect(bobs).toEqual([{ id: "scribe", flow: OTHER, standard: false, description: null, forkedFrom: null, edited: false, name: null, teamName: null, settings: {} }]);
    const session = await h.client("alice").ensureWorkerSession({ worker: "scribe" });
    expect((await h.turn("alice", session.id)).output).toMatchObject({ instructions: "Alice's.", skills: [] });
  });

  it("BR-5 · a worker of one organization isn't on the same user's roster in another", async () => {
    const h = host();
    await h.rosterAction("alice", "hire", { id: "scribe", flow: FIXTURE }, "acme");
    const elsewhere = (await h.client("alice", "globex").roster()).filter((entry) => !entry.standard);
    expect(elsewhere).toEqual([]);
  });

  it("BR-6 · refuses a flow that isn't a worker flow, and settings the flow's schema refuses, writing nothing", async () => {
    const h = host();
    const unknownFlow = await h.rosterAction("alice", "hire", { id: "a", flow: "nope" });
    expect(messageOf(unknownFlow.error)).toContain('names flow "nope", which isn\'t a worker flow here');
    const badSetting = await h.rosterAction("alice", "hire", { id: "b", flow: FIXTURE, settings: { colour: "red" } });
    expect(messageOf(badSetting.error)).toContain("colour");
    expect(messageOf(badSetting.error)).toMatch(/"colour" is not a declared setting\. Nothing was written\.$/);
    expect((await h.client("alice").roster()).filter((entry) => !entry.standard)).toEqual([]);
  });

  it("BR-6 · refuses a flow kept for standard workers", async () => {
    const h = host({ standardOnly: true });
    const refused = await h.rosterAction("alice", "hire", { id: "a", flow: FIXTURE });
    expect(messageOf(refused.error)).toContain("keeps for declared workers");
  });

  it("BR-6a · refuses a grant of a document the flow doesn't declare, naming it", async () => {
    const h = host();
    const refused = await h.rosterAction("alice", "hire", { id: "a", flow: FIXTURE, settings: { resources: ["payroll"] } });
    expect(messageOf(refused.error)).toContain("payroll");
    expect((await h.rosterAction("alice", "hire", { id: "b", flow: FIXTURE, settings: { resources: ["handbook"] } })).error).toBeUndefined();
  });

  it("refuses a skill nothing registers, naming the skills that are, so the hire can be made again with one of them or none", async () => {
    const h = host({ skills: [skill("summarize"), skill("cite")] });
    const refused = await h.rosterAction("alice", "hire", { id: "auditor", flow: FIXTURE, skills: ["license auditing"] });
    expect(messageOf(refused.error)).toBe(
      'Worker "auditor" names skill "license auditing", which this installation doesn\'t register. ' +
        'Remove it, or register it. Skills it registers: "cite", "summarize". Nothing was written.'
    );
    expect((await h.client("alice").roster()).filter((entry) => !entry.standard)).toEqual([]);
    // The hire made again as the refusal says lands.
    expect((await h.rosterAction("alice", "hire", { id: "auditor", flow: FIXTURE, skills: ["cite"] })).error).toBeUndefined();

    const none = host({ skills: [] });
    const bare = await none.rosterAction("alice", "hire", { id: "auditor", flow: FIXTURE, skills: ["a", "b"] });
    expect(messageOf(bare.error)).toBe(
      'Worker "auditor" names skill "a", which this installation doesn\'t register. Remove it, or register it; ' +
        'names skill "b", which this installation doesn\'t register. Remove it, or register it. ' +
        "It registers no skills. Nothing was written."
    );
  });
});

describe("forking a worker", () => {
  it("BR-2 · copies a standard worker's configuration and shared instructions under a new id, and a later file edit doesn't reach it", async () => {
    const h = host();
    expect((await h.rosterAction("alice", "fork", { from: "researcher", id: "my-researcher" })).error).toBeUndefined();
    const edited = bootHost(h.stores, { standard: standardWorkers({ researcherBody: "Research quickly." }) });
    const fork = await edited.client("alice").ensureWorkerSession({ worker: "my-researcher" });
    expect((await edited.turn("alice", fork.id)).output).toMatchObject({
      worker: "my-researcher",
      standard: false,
      instructions: "Research carefully.",
      teamInstructions: "We cite sources.",
      tone: "formal",
      skills: ["cite"]
    });
    const original = await edited.create("alice", FIXTURE, { state: { workerId: "researcher" } });
    expect((await edited.turn("alice", original.body.session!.id)).output).toMatchObject({ instructions: "Research quickly." });
  });

  it("BR-2 · leaves the standard worker unchanged for everyone", async () => {
    const h = host();
    await h.rosterAction("alice", "fork", { from: "researcher", id: "mine" });
    await h.rosterAction("alice", "edit", { id: "mine", instructions: "Mine now." });
    const bobs = await h.create("bob", FIXTURE, { state: { workerId: "researcher" } });
    expect((await h.turn("bob", bobs.body.session!.id)).output).toMatchObject({ instructions: "Research carefully." });
  });

  it("BR-4 · refuses a fork under a standard worker's id, or an id already on the roster", async () => {
    const h = host();
    expect(messageOf((await h.rosterAction("alice", "fork", { from: "researcher", id: "planner" })).error)).toContain(
      '"planner" is a standard worker'
    );
    await h.rosterAction("alice", "fork", { from: "researcher", id: "mine" });
    expect(messageOf((await h.rosterAction("alice", "fork", { from: "researcher", id: "mine" })).error)).toContain(
      "already on your roster"
    );
  });

  it("BR-19c · a fork of a worker with sessions starts with none; the sessions stay with the original", async () => {
    const h = host();
    await h.rosterAction("alice", "hire", { id: "scribe", flow: FIXTURE });
    const alice = h.client("alice");
    const original = await alice.ensureWorkerSession({ worker: "scribe" });
    await h.rosterAction("alice", "fork", { from: "scribe", id: "scribe-2" });
    expect(await alice.findWorkerSession({ worker: "scribe-2" })).toBeUndefined();
    expect((await alice.findWorkerSession({ worker: "scribe" }))?.id).toBe(original.id);
    expect((await h.turn("alice", original.id)).output).toMatchObject({ worker: "scribe" });
  });
});

describe("firing a worker", () => {
  it("BR-7 · deletes the row; its sessions stay readable, a new turn is refused naming it fired, on every host", async () => {
    const h = host();
    await h.rosterAction("alice", "hire", { id: "scribe", flow: FIXTURE });
    const session = await h.client("alice").ensureWorkerSession({ worker: "scribe" });
    const second = bootHost(h.stores);
    expect((await second.turn("alice", session.id)).error).toBeUndefined();

    expect((await h.rosterAction("alice", "fire", { id: "scribe" })).error).toBeUndefined();
    expect(messageOf((await second.turn("alice", session.id)).error)).toContain('Worker "scribe" was fired');
    const read = await h.fetcherFor("alice")(`/api/flows/sessions/${session.id}`);
    expect(read.status).toBe(200);
    expect((await h.client("alice").roster()).filter((entry) => !entry.standard)).toEqual([]);
  });

  it("refuses to fire a worker that isn't on the roster", async () => {
    const h = host();
    expect(messageOf((await h.rosterAction("alice", "fire", { id: "nobody" })).error)).toContain('No worker "nobody"');
  });
});

describe("what a worker runs with", () => {
  it("BR-20 · an edit reaches the next turn on every host, with no restart", async () => {
    const h = host();
    await h.rosterAction("alice", "hire", { id: "scribe", flow: FIXTURE, settings: { tone: "terse" } });
    const second = bootHost(h.stores);
    const session = await h.client("alice").ensureWorkerSession({ worker: "scribe" });
    expect((await second.turn("alice", session.id)).output).toMatchObject({ tone: "terse" });
    await h.rosterAction("alice", "edit", { id: "scribe", settings: { tone: "warm" } });
    expect((await second.turn("alice", session.id)).output).toMatchObject({ tone: "warm" });
  });

  it("an edit's settingsPatch changes the settings it names and keeps the rest, which the app may not even see", async () => {
    // An app shows a worker only its `showSettings`; changing one of those (a reply model, say) by
    // replacing the settings whole would drop the ones it can't see, like a grant of a document.
    const h = host();
    await h.rosterAction("alice", "hire", { id: "scribe", flow: FIXTURE, settings: { tone: "terse", resources: ["handbook"] } });
    const session = await h.client("alice").ensureWorkerSession({ worker: "scribe" });
    await h.client("alice").edit({ id: "scribe", settingsPatch: { tone: "warm" } });
    expect((await h.turn("alice", session.id)).output).toMatchObject({ tone: "warm", handbook: true, ledger: false });
    await expect(h.client("alice").edit({ id: "scribe", settings: {}, settingsPatch: { tone: "x" } })).rejects.toThrow();
  });

  it("BR-22 · a configuration naming a skill this host doesn't register refuses that turn, naming it, and leaves the row", async () => {
    const h = host({ skills: [skill("cite"), skill("summarize")] });
    await h.rosterAction("alice", "hire", { id: "scribe", flow: FIXTURE, skills: ["summarize"] });
    const session = await h.client("alice").ensureWorkerSession({ worker: "scribe" });
    expect((await h.turn("alice", session.id)).output).toMatchObject({ skills: ["summarize"] });

    const narrower = bootHost(h.stores, { skills: [skill("cite")] });
    expect(messageOf((await narrower.turn("alice", session.id)).error)).toContain('names skill "summarize"');
    expect((await h.turn("alice", session.id)).output).toMatchObject({ skills: ["summarize"] });
  });

  it("BR-22a · a user's worker on a flow since kept for standard workers refuses its turn; the row is untouched", async () => {
    const h = host();
    await h.rosterAction("alice", "hire", { id: "scribe", flow: FIXTURE });
    const session = await h.client("alice").ensureWorkerSession({ worker: "scribe" });
    const kept = bootHost(h.stores, { standardOnly: true });
    expect(messageOf((await kept.turn("alice", session.id)).error)).toContain("keeps for declared workers");
    expect((await h.turn("alice", session.id)).output).toMatchObject({ worker: "scribe" });
    const standard = await kept.create("alice", FIXTURE, { state: { workerId: "researcher" } });
    expect((await kept.turn("alice", standard.body.session!.id)).error).toBeUndefined();
  });

  it("BR-24 · a worker granted one document reaches it and not the flow's other document, on each turn", async () => {
    const h = host();
    await h.rosterAction("alice", "hire", { id: "reader", flow: FIXTURE, settings: { resources: ["handbook"] } });
    await h.rosterAction("alice", "hire", { id: "open", flow: FIXTURE });
    const reader = await h.client("alice").ensureWorkerSession({ worker: "reader" });
    const open = await h.client("alice").ensureWorkerSession({ worker: "open" });
    expect((await h.turn("alice", reader.id)).output).toMatchObject({ handbook: true, ledger: false });
    expect((await h.turn("alice", open.id)).output).toMatchObject({ handbook: true, ledger: true });
  });
});

describe("hiring, editing and firing from an app", () => {
  it("the workforce client's hire, edit and fire write the user's roster through their roster session, with no restart", async () => {
    const h = host();
    const app = h.client("alice");
    expect(await app.hire({ id: "scribe", flow: FIXTURE, instructions: "Write it down." })).toEqual({ id: "scribe", flow: FIXTURE });
    expect((await app.roster()).find((entry) => entry.id === "scribe")).toMatchObject({ standard: false, flow: FIXTURE });
    const session = await app.ensureWorkerSession({ worker: "scribe" });
    expect((await h.turn("alice", session.id)).output).toMatchObject({ worker: "scribe", instructions: "Write it down." });

    await app.edit({ id: "scribe", instructions: "Answer in one sentence." });
    expect((await h.turn("alice", session.id)).output).toMatchObject({ instructions: "Answer in one sentence." });

    expect(await app.fire("scribe")).toEqual({ id: "scribe" });
    expect((await app.roster()).some((entry) => entry.id === "scribe")).toBe(false);
    expect(messageOf((await h.turn("alice", session.id)).error)).toContain('Worker "scribe" was fired');
  });

  it("the client's fire refuses a standard worker, writing nothing", async () => {
    const h = host();
    const app = h.client("alice");
    await expect(app.fire("researcher")).rejects.toThrow(/standard worker/);
    expect((await app.roster()).filter((entry) => !entry.standard || entry.edited)).toEqual([]);
  });
});

// FIX-2526.
describe("naming a worker, and editing a standard one", () => {
  const rowOf = async (h: ReturnType<typeof host>, user: string, id: string) =>
    (await h.client(user).roster()).filter((entry) => entry.id === id);

  it("a name rides hire and edit to the roster, and a rename leaves the id and its conversation alone", async () => {
    const h = host();
    const app = h.client("alice");
    await app.hire({ id: "tester", flow: FIXTURE, name: "Tess", instructions: "Test things." });
    const session = await app.ensureWorkerSession({ worker: "tester" });
    expect((await rowOf(h, "alice", "tester")).map((entry) => entry.name)).toEqual(["Tess"]);

    await app.edit({ id: "tester", name: "QA Bot" });
    expect(await rowOf(h, "alice", "tester")).toMatchObject([{ id: "tester", name: "QA Bot", standard: false, edited: false }]);
    // The same conversation, the same worker, the instructions it had.
    expect((await app.ensureWorkerSession({ worker: "tester" })).id).toBe(session.id);
    expect((await h.turn("alice", session.id)).output).toMatchObject({ worker: "tester", instructions: "Test things." });

    await app.edit({ id: "tester", name: "   " });
    expect((await rowOf(h, "alice", "tester")).map((entry) => entry.name)).toEqual([null]);
  });

  // BP-030.
  it("a worker stored before names existed reads as having none", async () => {
    const { parseWorkerResourceState } = await import("../src/workers/worker-row");
    expect(parseWorkerResourceState({ flow: FIXTURE })).toMatchObject({ worker: { name: null } });
  });

  it("an edit to a standard worker is the user's copy under its id: the next turn on the same session runs it, and nobody else's does", async () => {
    const h = host();
    const app = h.client("alice");
    const session = await app.ensureWorkerSession({ worker: "researcher" });
    expect((await h.turn("alice", session.id)).output).toMatchObject({ instructions: "Research carefully." });

    await app.edit({ id: "researcher", name: "Ada", additionalInstructions: "Research twice." });
    // The file's other settings, skills and team text came with the copy.
    expect((await h.turn("alice", session.id)).output).toMatchObject({
      worker: "researcher",
      instructions: "Research carefully.\n\n## Additional instructions\n\nResearch twice.",
      teamInstructions: "We cite sources.",
      tone: "formal",
      skills: ["cite"]
    });
    expect((await app.ensureWorkerSession({ worker: "researcher" })).id).toBe(session.id);
    // Listed once, still standard, marked edited, under the new name.
    expect(await rowOf(h, "alice", "researcher")).toMatchObject([
      { id: "researcher", standard: true, edited: true, name: "Ada", forkedFrom: null, description: "Finds things out." }
    ]);

    const bobs = await h.client("bob").ensureWorkerSession({ worker: "researcher" });
    expect((await h.turn("bob", bobs.id)).output).toMatchObject({ instructions: "Research carefully." });
    expect(await rowOf(h, "bob", "researcher")).toMatchObject([{ edited: false, name: null }]);
  });

  it("the server roster, which the identity line reads, names the copy once with its new name, for its user only", async () => {
    const h = host();
    await h.client("alice").edit({ id: "researcher", name: "Ada" });
    const mine = await h.client("alice").ensureWorkerSession({ worker: "planner" });
    const theirs = await h.client("bob").ensureWorkerSession({ worker: "planner" });
    const read = async (user: string, id: string) =>
      ((await h.turn(user, id, "roster", OTHER)).output?.roster ?? []).filter((row) => row.id === "researcher");
    expect(await read("alice", mine.id)).toEqual([{ id: "researcher", name: "Ada", standard: true }]);
    expect(await read("bob", theirs.id)).toEqual([{ id: "researcher", name: null, standard: true }]);
  });

  it("the copy keeps its own file's skills and packages: a name-only edit changes nothing else about the turn", async () => {
    // Two standard workers with a skill of one name and different content, and one
    // that takes a package from its team's library: the installation-wide catalog
    // and the org's packages would give the copy someone else's skill, or no package.
    const own = (name: string, text: string): InitialSkill => ({ name, skillMd: `---\nname: ${name}\ndescription: ${name}\n---\n${text}` });
    const escalation = { name: "escalation", path: "teams/sec/packages/escalation", level: "team" as const, team: "sec", description: "Escalation.", instructions: "Page the on-call." };
    const standard: WorkerManifest[] = [
      { id: "qa.tester", declared: { flow: FIXTURE, description: "Tests." }, body: "Test.", skills: [own("review", "Review for bugs.")] },
      {
        id: "sec.auditor",
        declared: { flow: FIXTURE, description: "Audits.", packages: ["escalation"] },
        body: "Audit.",
        skills: [own("review", "Review for vulnerabilities.")],
        packages: [escalation]
      }
    ];
    const h = bootHost(createInMemoryStores(), { standard });
    const app = h.client("alice");
    const session = await app.ensureWorkerSession({ worker: "sec.auditor" });
    const before = (await h.turn("alice", session.id)).output;
    expect(before?.skillMds).toEqual([expect.stringContaining("Review for vulnerabilities.")]);

    await app.edit({ id: "sec.auditor", name: "Auditor" });
    const after = await h.turn("alice", session.id);
    expect(after.error).toBeUndefined();
    expect(after.output?.skillMds).toEqual(before?.skillMds);
    expect(await rowOf(h, "alice", "sec.auditor")).toMatchObject([{ name: "Auditor", edited: true }]);
  });

  it("a fork of an edited standard worker starts from the user's copy, without its name", async () => {
    const h = host();
    const app = h.client("alice");
    await app.edit({ id: "researcher", name: "Ada", additionalInstructions: "Research twice." });
    await app.fork("researcher", "researcher-2");
    const session = await app.ensureWorkerSession({ worker: "researcher-2" });
    // The fork is the user's own: it takes the file's core and the additions as they stand, and both are now editable.
    expect((await h.turn("alice", session.id)).output).toMatchObject({ instructions: "Research carefully.\n\n## Additional instructions\n\nResearch twice.", teamInstructions: "We cite sources.", tone: "formal" });
    expect(await app.instructions("researcher-2")).toEqual({ instructions: "Research carefully.", additionalInstructions: "Research twice.", fixed: false });
    expect(await rowOf(h, "alice", "researcher-2")).toMatchObject([{ name: null, forkedFrom: "researcher", standard: false }]);
  });

  it("a later edit of the copy takes any field but the core instructions, and keeps the additions", async () => {
    const h = host();
    const app = h.client("alice");
    await app.edit({ id: "researcher", additionalInstructions: "Research twice." });
    await app.edit({ id: "researcher", skills: [], settings: { tone: "plain" } });
    const session = await app.ensureWorkerSession({ worker: "researcher" });
    expect((await h.turn("alice", session.id)).output).toMatchObject({ instructions: "Research carefully.\n\n## Additional instructions\n\nResearch twice.", tone: "plain", skills: [] });
  });

  // The live miss: an app's edited lead worker never got a capability its file gained after the edit.
  it("a capability the file gains after the edit reaches the copy; a fork keeps what it copied", async () => {
    const h = host();
    const app = h.client("alice");
    await app.edit({ id: "researcher", settingsPatch: { tone: "plain" } });
    await app.fork("researcher", "my-researcher");

    const grown = bootHost(h.stores, { standard: standardWorkers({ researcherCapabilities: { routines: ["tools"], hireWorkers: ["tools"] } }) });
    const copy = await grown.client("alice").ensureWorkerSession({ worker: "researcher" });
    expect((await grown.turn("alice", copy.id)).output).toMatchObject({ tone: "plain", capabilities: { routines: ["tools"], hireWorkers: ["tools"] } });
    const fork = await grown.client("alice").ensureWorkerSession({ worker: "my-researcher" });
    expect((await grown.turn("alice", fork.id)).output?.capabilities).toEqual({ routines: ["tools"] });
  });

  it("a tool the file's `tools:` line gains after the edit reaches the copy", async () => {
    const h = host();
    await h.client("alice").edit({ id: "planner", name: "Pat" });
    const grown = bootHost(h.stores, { standard: standardWorkers({ plannerTools: ["search", "hire"] }) });
    const session = await grown.client("alice").ensureWorkerSession({ worker: "planner" });
    expect((await grown.turn("alice", session.id, "hello", OTHER)).output?.tools).toEqual(["search", "hire"]);
  });

  // A grant the file drops is revoked: a copy can't keep what its file no longer allows.
  it("a capability or tool the file drops leaves the copy", async () => {
    const h = host();
    const app = h.client("alice");
    await app.edit({ id: "researcher", name: "Ada" });
    await app.edit({ id: "planner", name: "Pat" });
    const shrunk = bootHost(h.stores, { standard: standardWorkers({ researcherCapabilities: {}, plannerTools: [] }) });
    const researcher = await shrunk.client("alice").ensureWorkerSession({ worker: "researcher" });
    expect((await shrunk.turn("alice", researcher.id)).output?.capabilities).toEqual({});
    const planner = await shrunk.client("alice").ensureWorkerSession({ worker: "planner" });
    expect((await shrunk.turn("alice", planner.id, "hello", OTHER)).output?.tools).toEqual([]);
  });

  // BP-030: a copy saved before this kept the file's grants as they stood then; it runs on the file's as they stand now.
  it("a copy stored with the file's old capabilities and tools runs on the file's current ones, gained and dropped", async () => {
    const h = host();
    await h.stores.resourceState.set(
      "user",
      "alice:~org:acme",
      "workforce/workers/researcher",
      { flow: FIXTURE, name: null, description: "Finds things out.", instructions: null, teamInstructions: "We cite sources.", skills: ["cite"], settings: { tone: "plain", capabilities: { routines: ["tools"], consult: ["read"] } }, forkedFrom: "researcher" },
      "any"
    );
    await h.stores.resourceState.set(
      "user",
      "alice:~org:acme",
      "workforce/workers/planner",
      { flow: OTHER, name: "Pat", description: "Plans.", instructions: null, skills: [], settings: { tools: ["search", "fetch"] }, forkedFrom: "planner" },
      "any"
    );
    const grown = bootHost(h.stores, { standard: standardWorkers({ researcherCapabilities: { hireWorkers: ["tools"] }, plannerTools: ["search", "hire"] }) });
    const session = await grown.client("alice").ensureWorkerSession({ worker: "researcher" });
    const { tone, capabilities } = (await grown.turn("alice", session.id)).output ?? {};
    expect({ tone, capabilities }).toEqual({ tone: "plain", capabilities: { hireWorkers: ["tools"] } });
    const planner = await grown.client("alice").ensureWorkerSession({ worker: "planner" });
    expect((await grown.turn("alice", planner.id, "hello", OTHER)).output?.tools).toEqual(["search", "hire"]);
  });

  it("refuses an edit that names a standard worker's capabilities or tools, writing nothing; a hired worker's are its own", async () => {
    const h = host();
    const app = h.client("alice");
    for (const input of [
      { id: "researcher", name: "Ada", settingsPatch: { capabilities: { consult: ["read"] } } },
      { id: "planner", name: "Pat", settings: { tools: ["search", "fetch"] } }
    ]) {
      const refused = await h.rosterAction("alice", "edit", input);
      expect(messageOf(refused.error)).toMatch(/is a standard worker: its (capabilities|tools) come from its file\. Fork it.*Nothing was written\.$/);
    }
    expect((await app.roster()).filter((entry) => entry.standard)).toMatchObject([{ edited: false }, { edited: false }]);

    await app.hire({ id: "tester", flow: FIXTURE });
    await app.edit({ id: "tester", settingsPatch: { capabilities: { consult: ["read"] } } });
    const session = await app.ensureWorkerSession({ worker: "tester" });
    expect((await h.turn("alice", session.id)).output?.capabilities).toEqual({ consult: ["read"] });
  });

  // A client that edits by sending back the whole `settings` it read carries the file's grants unchanged.
  it("takes a whole-settings edit that carries the file's grants unchanged, and refuses one that changes them", async () => {
    const h = host();
    const app = h.client("alice");
    await app.edit({ id: "researcher", settings: { tone: "plain", capabilities: { routines: ["tools"] } } });
    const session = await app.ensureWorkerSession({ worker: "researcher" });
    expect((await h.turn("alice", session.id)).output).toMatchObject({ tone: "plain", capabilities: { routines: ["tools"] } });
    const changed = await h.rosterAction("alice", "edit", { id: "researcher", settings: { tone: "terse", capabilities: { routines: ["tools"], consult: ["read"] } } });
    expect(messageOf(changed.error)).toMatch(/its capabilities come from its file/);
  });

  it("the roster shows an edited standard worker's grants as its file has them now", async () => {
    const h = host({ showSettings: ["tone", "capabilities"] });
    await h.stores.resourceState.set(
      "user",
      "alice:~org:acme",
      "workforce/workers/researcher",
      { flow: FIXTURE, name: "Ada", description: "Finds things out.", instructions: null, skills: ["cite"], settings: { tone: "plain", capabilities: { consult: ["read"] } }, forkedFrom: "researcher" },
      "any"
    );
    expect(await rowOf(h, "alice", "researcher")).toMatchObject([{ edited: true, name: "Ada", settings: { tone: "plain", capabilities: { routines: ["tools"] } } }]);
  });

  // A worker of the user's own that an app's later standard worker happens to share an id with is not a copy.
  it("an edit leaves the grants of a worker of the user's own under a standard worker's id", async () => {
    const h = host();
    await h.stores.resourceState.set(
      "user",
      "alice:~org:acme",
      "workforce/workers/researcher",
      { flow: FIXTURE, name: null, description: "Mine.", instructions: "Mine.", skills: [], settings: { capabilities: { consult: ["read"] } }, forkedFrom: null },
      "any"
    );
    const app = h.client("alice");
    await app.edit({ id: "researcher", name: "Mine" });
    const session = await app.ensureWorkerSession({ worker: "researcher" });
    expect((await h.turn("alice", session.id)).output?.capabilities).toEqual({ consult: ["read"] });
  });

  // With no file to read, the copy runs on what it stored: it still runs, on its grants as last saved.
  it("a copy whose standard worker is gone runs on the grants it stored", async () => {
    const h = host();
    await h.stores.resourceState.set(
      "user",
      "alice:~org:acme",
      "workforce/workers/researcher",
      { flow: FIXTURE, name: "Ada", description: "Finds things out.", instructions: null, skills: [], settings: { capabilities: { consult: ["read"] } }, forkedFrom: "researcher" },
      "any"
    );
    const gone = bootHost(h.stores, { standard: standardWorkers().filter((worker) => worker.id !== "researcher") });
    const session = await gone.client("alice").ensureWorkerSession({ worker: "researcher" });
    expect((await gone.turn("alice", session.id)).output?.capabilities).toEqual({ consult: ["read"] });
  });

  it("reset deletes the copy, so the next turn reads the file again; it refuses when there is nothing to reset", async () => {
    const h = host();
    const app = h.client("alice");
    await app.edit({ id: "researcher", name: "Ada", additionalInstructions: "Research twice." });
    await app.reset("researcher");
    const session = await app.ensureWorkerSession({ worker: "researcher" });
    expect((await h.turn("alice", session.id)).output).toMatchObject({ instructions: "Research carefully.", tone: "formal" });
    expect(await rowOf(h, "alice", "researcher")).toMatchObject([{ standard: true, edited: false, name: null }]);

    await expect(app.reset("researcher")).rejects.toThrow(/haven't edited "researcher"/);
    await app.hire({ id: "tester", flow: FIXTURE });
    await expect(app.reset("tester")).rejects.toThrow(/isn't a standard worker/);
  });

  it("a standard worker on a flow kept for standard workers can't be edited, and nothing is written", async () => {
    const h = host({ standardOnly: true });
    const refused = await h.rosterAction("alice", "edit", { id: "researcher", additionalInstructions: "x" });
    expect(messageOf(refused.error)).toContain("keeps for declared workers");
    // Naming another flow doesn't get around it: the file's worker is checked before the edit.
    const moved = await h.rosterAction("alice", "edit", { id: "researcher", flow: OTHER, name: "Changed" });
    expect(messageOf(moved.error)).toContain("keeps for declared workers");
    expect(await rowOf(h, "alice", "researcher")).toMatchObject([{ edited: false, name: null }]);
  });

  it("a standard worker keeps its file's flow: board tasks are routed by the file, so an edit can't move it", async () => {
    const h = host();
    const moved = await h.rosterAction("alice", "edit", { id: "researcher", flow: OTHER, name: "Changed" });
    expect(messageOf(moved.error)).toContain(`runs on "${FIXTURE}"`);
    expect(await rowOf(h, "alice", "researcher")).toMatchObject([{ edited: false }]);
    // Naming its own flow is no change, and the rest of the edit lands.
    await h.rosterAction("alice", "edit", { id: "researcher", flow: FIXTURE, name: "Changed" });
    expect(await rowOf(h, "alice", "researcher")).toMatchObject([{ edited: true, name: "Changed" }]);
  });
});

describe("a standard worker's core instructions, and the user's additional instructions", () => {
  const ADDED = (core: string, added: string) => `${core}\n\n## Additional instructions\n\n${added}`;
  const legacyCopy = async (h: ReturnType<typeof host>, instructions: string) =>
    h.stores.resourceState.set(
      "user",
      "alice:~org:acme",
      "workforce/workers/researcher",
      { flow: FIXTURE, name: null, description: "Finds things out.", instructions, teamInstructions: "We cite sources.", skills: ["cite"], settings: { tone: "formal" }, forkedFrom: "researcher" },
      "any"
    );

  it("refuses to replace a standard worker's own instructions, through the client or the roster action, and writes nothing", async () => {
    const h = host();
    await expect(h.client("alice").edit({ id: "researcher", instructions: "Research twice." })).rejects.toThrow(/core instructions can't be replaced.*additionalInstructions/);
    const refused = await h.rosterAction("alice", "edit", { id: "researcher", name: "Ada", instructions: "Research twice." });
    expect(messageOf(refused.error)).toMatch(/Nothing was written\.$/);
    expect((await h.client("alice").roster()).filter((entry) => entry.id === "researcher")).toMatchObject([{ edited: false, name: null }]);
    const session = await h.client("alice").ensureWorkerSession({ worker: "researcher" });
    expect((await h.turn("alice", session.id)).output).toMatchObject({ instructions: "Research carefully." });
  });

  it("appends additional instructions after the core ones under their own heading, and the core still follows the file", async () => {
    const h = host();
    const app = h.client("alice");
    await app.edit({ id: "researcher", additionalInstructions: "Answer in French." });
    const session = await app.ensureWorkerSession({ worker: "researcher" });
    expect((await h.turn("alice", session.id)).output).toMatchObject({
      instructions: ADDED("Research carefully.", "Answer in French."),
      teamInstructions: "We cite sources."
    });
    // A later change to the file's text reaches the user's copy: only the additions are theirs.
    const edited = bootHost(h.stores, { standard: standardWorkers({ researcherBody: "Research quickly." }) });
    expect((await edited.turn("alice", session.id)).output).toMatchObject({ instructions: ADDED("Research quickly.", "Answer in French.") });
  });

  it("clearing the additional instructions puts the core prompt back as it was", async () => {
    const h = host();
    const app = h.client("alice");
    await app.edit({ id: "researcher", additionalInstructions: "Answer in French." });
    await app.edit({ id: "researcher", additionalInstructions: "   " });
    const session = await app.ensureWorkerSession({ worker: "researcher" });
    expect((await h.turn("alice", session.id)).output).toMatchObject({ instructions: "Research carefully." });
    expect(await app.instructions("researcher")).toEqual({ instructions: "Research carefully.", additionalInstructions: null, fixed: true });
  });

  it("a worker the user hired keeps instructions they can replace, and takes additions too", async () => {
    const h = host();
    const app = h.client("alice");
    await app.hire({ id: "tester", flow: FIXTURE, instructions: "Test things." });
    expect(await app.instructions("tester")).toEqual({ instructions: "Test things.", additionalInstructions: null, fixed: false });
    await app.edit({ id: "tester", instructions: "Test everything.", additionalInstructions: "Be brief." });
    const session = await app.ensureWorkerSession({ worker: "tester" });
    expect((await h.turn("alice", session.id)).output).toMatchObject({ instructions: ADDED("Test everything.", "Be brief.") });
    expect(await app.instructions("tester")).toEqual({ instructions: "Test everything.", additionalInstructions: "Be brief.", fixed: false });
  });

  it("reads a standard worker's core and the user's additions, for that user only, and refuses a worker not on the roster", async () => {
    const h = host();
    const app = h.client("alice");
    expect(await app.instructions("researcher")).toEqual({ instructions: "Research carefully.", additionalInstructions: null, fixed: true });
    await app.edit({ id: "researcher", additionalInstructions: "Answer in French." });
    expect(await app.instructions("researcher")).toEqual({ instructions: "Research carefully.", additionalInstructions: "Answer in French.", fixed: true });
    expect(await h.client("bob").instructions("researcher")).toMatchObject({ additionalInstructions: null });
    await expect(app.instructions("nobody")).rejects.toThrow();
  });

  // BP-030: the old dialog replaced a standard worker's instructions whole.
  it("a copy saved with replaced instructions keeps that text, now as additional instructions after the core, and shows it", async () => {
    const h = host();
    await legacyCopy(h, "Research twice.");
    const app = h.client("alice");
    expect(await app.instructions("researcher")).toEqual({ instructions: "Research carefully.", additionalInstructions: "Research twice.", fixed: true });
    const session = await app.ensureWorkerSession({ worker: "researcher" });
    expect((await h.turn("alice", session.id)).output).toMatchObject({ instructions: ADDED("Research carefully.", "Research twice.") });
    // A save of the additions takes over from the carried text: clearing them leaves the core alone.
    await app.edit({ id: "researcher", additionalInstructions: null });
    expect((await h.turn("alice", session.id)).output).toMatchObject({ instructions: "Research carefully." });
    expect(await app.instructions("researcher")).toMatchObject({ additionalInstructions: null });
  });

  it("a copy saved by a name-only edit, its instructions the file's, carries no additions", async () => {
    const h = host();
    await legacyCopy(h, "Research carefully.");
    expect(await h.client("alice").instructions("researcher")).toMatchObject({ additionalInstructions: null });
  });

  // BP-030: an old copy stored the file's text as it was then, and the file has changed since. That
  // text is the file's, not the user's: the dialog shows no additions, and the turn reads the core once.
  describe("a copy that stored an older version of the file's text", () => {
    const CORE = "You research for the team, in one long conversation.\n\nCite every source you use, by its path or URL.\n\nSay what you couldn't check.";
    const OLDER = "You research for the team, in one long conversation.\n\nCite sources.";
    const grown = (h: ReturnType<typeof host>) => bootHost(h.stores, { standard: standardWorkers({ researcherBody: CORE }) });
    const stored = (h: ReturnType<typeof host>, fields: Record<string, unknown>) =>
      h.stores.resourceState.set(
        "user",
        "alice:~org:acme",
        "workforce/workers/researcher",
        { flow: FIXTURE, name: null, description: "Finds things out.", instructions: null, skills: ["cite"], settings: { tone: "formal" }, forkedFrom: "researcher", ...fields },
        "any"
      );

    it.each([
      ["as its instructions", { instructions: OLDER }],
      ["already moved to its additions by a later edit", { additionalInstructions: OLDER }]
    ])("%s: shows no additions, and the turn holds the core once", async (_case, fields) => {
      const h = host();
      await stored(h, fields);
      const now = grown(h);
      expect(await now.client("alice").instructions("researcher")).toEqual({ instructions: CORE, additionalInstructions: null, fixed: true });
      const session = await now.client("alice").ensureWorkerSession({ worker: "researcher" });
      expect((await now.turn("alice", session.id)).output?.instructions).toBe(CORE);
    });

    it("a later edit doesn't write the file's text into the additions", async () => {
      const h = host();
      await stored(h, { instructions: OLDER });
      const now = grown(h);
      await now.client("alice").edit({ id: "researcher", name: "Ada" });
      const after = bootHost(h.stores, { standard: standardWorkers({ researcherBody: `${CORE}\n\nOne more rule.` }) });
      expect(await after.client("alice").instructions("researcher")).toMatchObject({ additionalInstructions: null });
    });

    it("text of the user's own, even one opening on the file's first line, stays their additions when it is short", async () => {
      const h = host();
      await stored(h, { additionalInstructions: "You research for the team, in one long conversation. Answer in French." });
      expect(await grown(h).client("alice").instructions("researcher")).toMatchObject({
        additionalInstructions: "You research for the team, in one long conversation. Answer in French."
      });
    });
  });
});
