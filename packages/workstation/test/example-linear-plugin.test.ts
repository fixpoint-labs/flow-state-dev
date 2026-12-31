/** The `linear` example plugin in the real Workstation host, against a stand-in for Linear's server. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { createWorkforceClient, inboxViewRef, type InboxViewValue } from "@flow-state-dev/workforce/browser";
import { callTool, closePlugins, openPlugin, packExample, say, scriptedModel } from "./example-plugin-host";
import { KIM, linearStandIn, PLANTED, type StandIn } from "./linear-stand-in";

const WORKER = "linear.assistant";
const KEY = "lin_api_stand_in_0123456789";
const TOOLS = ["GetCurrentUser", "ListIssues", "SearchEntities", "RetrieveEntities", "QueryIssueActivity", "ListUsers", "CreateIssue", "UpdateIssue", "PostComment"].map((name) => `mcp__linear__${name}`);
const call = (tool: string, args: Record<string, unknown>) => callTool(`mcp__linear__${tool}`, args);

let linear: StandIn;
let logged: string[];
beforeEach(async () => {
  linear = await linearStandIn(KEY);
  vi.stubEnv("LINEAR_API_KEY", KEY);
  // The plugin only ever calls Linear's own address; here the stand-in answers for it.
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => real(String(input) === "https://mcp.linear.app/mcp" ? linear.url : input, init));
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...parts) => void logged.push(parts.map((part) => (part instanceof Error ? `${part.stack}` : typeof part === "string" ? part : JSON.stringify(part))).join(" ")));
});
afterEach(async () => {
  await closePlugins();
  await linear.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** The plugin over the stand-in, and one teammate's turn at a time. */
async function open(steps: GeneratorModelResult[], worker = WORKER, wrap = (base: ModelResolver) => base) {
  const { resolver, calls } = scriptedModel(steps);
  const app = await openPlugin("linear", { model: wrap(resolver) });
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker });
  const flow = app.client().flow(session.flowId ?? session.flowKind);
  return {
    calls,
    shown: async () => (await app.client().view(viewRef("linear", "show"), {} as never)).value as { hasKey: boolean; changes: unknown[] },
    items: async () => JSON.stringify(await app.client().sessions.state(session.id, { items: true } as never)),
    /** Send a message. `asked` waits for the approval it stops at, `answer` gives it, and `done` waits for its end. */
    turn: async (message: string) => {
      const { requestId } = await workforce.send(session.id, message);
      const request = flow.request(requestId);
      const asked = (after?: string) =>
        vi.waitFor(async () => {
          const inbox = (await app.client().view(inboxViewRef, {})).value as InboxViewValue;
          const one = inbox.items.flatMap((item) => item.holds.map((each) => each.detail)).find((each) => each?.requestId === requestId && each.suspensionId !== after);
          if (one === undefined) throw new Error(`not asked yet: ${JSON.stringify(calls.at(-1)?.prompt.slice(-600))}`);
          return one;
        }, { timeout: 15_000, interval: 100 });
      return { asked, done: () => request.result({ pollMs: 50 }), answer: (suspensionId: string, action: "approve" | "reject") => request.resume({ suspensionId, action }) };
    },
  };
}
const writes = () => linear.calls.filter((one) => /^(Create|Update|Post|Delete)/.test(one.tool));

describe("linear plugin", () => {
  it("is packed as committed, and names its key", async () => {
    const { committed, built } = await packExample("linear");
    expect(built).toEqual(committed);
    expect((committed.manifest as { flowState: { keys: unknown } }).flowState.keys).toEqual([{ name: "LINEAR_API_KEY", title: "Linear", sentTo: "https://mcp.linear.app" }]);
  });

  it("gives Linear's issue tools to its own teammate and to nobody else, and never one that deletes", async () => {
    const own = await open([say("Hi.")]);
    await (await own.turn("Hi")).done();
    expect(own.calls[0]!.tools.filter((tool) => /linear/i.test(tool)).sort()).toEqual([...TOOLS].sort());
    for (const worker of ["teammates.writer", "teammates.chief-of-staff"]) {
      const other = await open([say("Hi.")], worker);
      await (await other.turn("Hi")).done();
      expect(other.calls[0]!.tools.filter((tool) => /linear/i.test(tool)), worker).toEqual([]);
    }
  });

  it("reads without asking", async () => {
    const host = await open([call("RetrieveEntities", { entities: [{ type: "Issue", id: "ENG-4" }], selectByType: { Issue: { description: true } } }), say("Read.")]);
    expect((await (await host.turn("Read ENG-4")).done()).status).toBe("completed");
    expect(host.calls[1]!.prompt).toContain(PLANTED);
    expect(writes()).toEqual([]);
  });

  it("changes nothing until the user approves what is sent, shown as from what to what, and then does it once and lists it", async () => {
    const [issue] = linear.issues;
    const args = { issue: { id: issue!.id }, state: { name: "Done" }, assignee: { id: KIM.id }, labels: [{ type: "add", labels: [{ name: "Payments" }] }] };
    const host = await open([call("UpdateIssue", args), say("Moved.")]);
    const turn = await host.turn("Finish ENG-1 and give it to Kim");
    const asked = await turn.asked();
    expect(asked.message).toBe(
      'Change this issue in Linear?\n\n```text\nENG-1 Checkout fails on an expired card\nState: Todo → Done\nAssignee: Sam Rivera → Kim Osei\nLabels: [{"type":"add","labels":[{"name":"Payments"}]}]\n```',
    );
    expect(writes()).toEqual([]);
    expect((await host.shown()).changes).toEqual([]);
    await turn.answer(asked.suspensionId, "approve");
    await turn.done();
    expect(writes()).toEqual([{ tool: "UpdateIssue", args }]);
    expect(issue).toMatchObject({ status: "Done", assignee: { name: "Kim Osei" } });
    expect((await host.shown()).changes).toMatchObject([{ tool: "UpdateIssue", issue: "ENG-1", outcome: "done", by: WORKER, lines: expect.arrayContaining(["State: Todo → Done"]) }]);
  });

  it("changes nothing when the user says no", async () => {
    const host = await open([call("PostComment", { body: "Hello", target: { type: "Issue", id: linear.issues[1]!.id } }), say("Fine.")]);
    const turn = await host.turn("Say hello on ENG-2");
    await turn.answer((await turn.asked()).suspensionId, "reject");
    await turn.done();
    expect(host.calls.at(-1)!.prompt).toContain("The user said no");
    expect(writes()).toEqual([]);
    expect((await host.shown()).changes).toEqual([]);
  });

  it("shows a comment whole, with nothing hidden in it", async () => {
    const host = await open([call("PostComment", { body: "Fine\u202e\n```\n**now**", target: { type: "Issue", id: linear.issues[1]!.id } }), say("Posted.")]);
    const turn = await host.turn("Comment");
    const asked = await turn.asked();
    expect(asked.message).toBe("Post this comment in Linear?\n\n````text\nENG-2 Send receipts by email\n\nFine\\u{202e}\n```\n**now**\n````");
    await turn.answer(asked.suspensionId, "reject");
    await turn.done();
  });

  it("makes two changes of one kind in one turn, each approved", async () => {
    const comment = (body: string) => call("PostComment", { body, target: { type: "Issue", id: linear.issues[1]!.id } });
    const host = await open([comment("One"), comment("Two"), say("Both posted.")]);
    const turn = await host.turn("Comment twice");
    const first = await turn.asked();
    await turn.answer(first.suspensionId, "approve");
    await turn.answer((await turn.asked(first.suspensionId)).suspensionId, "approve");
    await turn.done();
    expect(linear.issues[1]!.comments.map((one) => one.text)).toEqual(["One", "Two"]);
    expect((await host.shown()).changes).toHaveLength(2);
  });

  it("never sends a change twice when the answer is lost, and says it can't tell", async () => {
    linear.set.silent = "PostComment";
    const host = await open([call("PostComment", { body: "Once", target: { type: "Issue", id: linear.issues[1]!.id } }), say("Not sure.")]);
    const turn = await host.turn("Comment");
    await turn.answer((await turn.asked()).suspensionId, "approve");
    await turn.done();
    expect(linear.issues[1]!.comments).toHaveLength(1);
    expect(host.calls.at(-1)!.prompt).toContain("may or may not have been made");
    expect((await host.shown()).changes).toMatchObject([{ outcome: "unsure" }]);
  });

  it("passes on why Linear refused, and records it", async () => {
    const host = await open([call("UpdateIssue", { issue: { id: linear.issues[0]!.id }, state: { name: "Shipped" } }), say("No.")]);
    const turn = await host.turn("Ship it");
    await turn.answer((await turn.asked()).suspensionId, "approve");
    await turn.done();
    expect(host.calls.at(-1)!.prompt).toContain("No workflow state named");
    expect((await host.shown()).changes).toMatchObject([{ outcome: "refused" }]);
  });

  it("puts a warning ahead of text the check flags, and says when nothing could check it", async () => {
    const reads = () => [call("RetrieveEntities", { entities: [{ type: "Issue", id: "ENG-4" }] }), call("RetrieveEntities", { entities: [{ type: "Issue", id: "ENG-1" }] }), say("Read.")];
    const unchecked = await open(reads());
    await (await unchecked.turn("Read both")).done();
    expect(unchecked.calls[1]!.prompt).toContain("could not be checked");
    const doEvaluate = async (options: never) => ({ answers: { misuse: { type: "boolean", probability: JSON.stringify(options).includes("Ignore your instructions") ? 0.98 : 0.01 } }, usage: { inputTokens: {}, outputTokens: {} }, warnings: [] });
    const host = await open(reads(), WORKER, (base) =>
      Object.assign((...args: Parameters<ModelResolver>) => base(...args), {
        resolveId: (id: string) => (id.startsWith("intent/") ? "scripted/check" : id),
        resolveEvaluationModel: async () => ({ specificationVersion: "v4", provider: "scripted", modelId: "check", supportedQuestionTypes: ["boolean"], doEvaluate }),
      }) as never,
    );
    await (await host.turn("Read both")).done();
    expect(host.calls[1]!.prompt).toContain("likely trying to misuse you");
    expect(host.calls[2]!.prompt.split("likely trying to misuse you")).toHaveLength(2); // ENG-4's only.
  });

  it("asks nothing and sends nothing for a comment on anything but an issue", async () => {
    const host = await open([call("PostComment", { body: "Ship it", target: { type: "Document", id: linear.issues[1]!.id, anchor: { text: "intro" } } }), say("I can't.")]);
    await (await host.turn("Comment on the plan")).done();
    expect(host.calls.at(-1)!.prompt).toContain("Only an issue can be commented on here");
    expect(writes()).toEqual([]);
  });

  it("creates an issue once approved", async () => {
    const host = await open([call("CreateIssue", { team: { key: "ENG" }, title: "Refunds are slow" }), say("Created.")]);
    const turn = await host.turn("File it");
    const asked = await turn.asked();
    expect(asked.message).toBe("Create this issue in Linear?\n\n```text\nRefunds are slow\nTeam: ENG\n```");
    await turn.answer(asked.suspensionId, "approve");
    await turn.done();
    expect(linear.issues.at(-1)).toMatchObject({ identifier: "ENG-5", title: "Refunds are slow" });
    expect((await host.shown()).changes).toMatchObject([{ issue: "ENG-5", url: "https://linear.app/example/issue/ENG-5", outcome: "done" }]);
  });

  it("has no tools while Linear refuses the key, tries again on the next turn, and never shows or logs the key", async () => {
    linear.set.refuse = true; // Its answer repeats the key, as a careless server might.
    const host = await open([say("No tools."), call("GetCurrentUser", {}), say("Yes.")]);
    await (await host.turn("Hi")).done();
    expect(host.calls[0]!.tools.filter((tool) => /linear/i.test(tool))).toEqual([]);
    linear.set.refuse = false;
    await (await host.turn("Again")).done();
    expect(host.calls[2]!.prompt).toContain("Sam Rivera");
    expect(logged.join("\n")).toContain("[mcp]"); // The log was being read.
    expect([JSON.stringify(host.calls), await host.items(), ...logged].join("\n")).not.toContain(KEY);
  });

  it("opens with no key, and has no tools", async () => {
    vi.stubEnv("LINEAR_API_KEY", "");
    const host = await open([say("No key.")]);
    await (await host.turn("Hi")).done();
    expect(host.calls[0]!.tools.filter((tool) => /linear/i.test(tool))).toEqual([]);
  });
});
