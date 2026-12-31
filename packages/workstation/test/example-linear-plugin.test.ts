/** The `linear` example plugin in the real Workstation host, against a stand-in for Linear's server. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GeneratorModelResult } from "@flow-state-dev/core/types";
import { createWorkforceClient, inboxViewRef, type InboxViewValue } from "@flow-state-dev/workforce/browser";
import { callTool, closePlugins, openPlugin, packExample, say, scriptedModel } from "./example-plugin-host";
import { linearStandIn, PLANTED, type StandIn } from "./linear-stand-in";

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
async function open(steps: GeneratorModelResult[], worker = WORKER) {
  const { resolver, calls } = scriptedModel(steps);
  const app = await openPlugin("linear", { model: resolver });
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker });
  const flow = app.client().flow(session.flowId ?? session.flowKind);
  return {
    calls,
    items: async () => JSON.stringify(await app.client().sessions.state(session.id, { items: true } as never)),
    /** Send a message. `asked` waits for the approval it stops at, `answer` gives it, and `done` waits for its end. */
    turn: async (message: string) => {
      const { requestId } = await workforce.send(session.id, message);
      const request = flow.request(requestId);
      const asked = () =>
        vi.waitFor(async () => {
          const inbox = (await app.client().view(inboxViewRef, {})).value as InboxViewValue;
          const one = inbox.items.flatMap((item) => item.holds.map((each) => each.detail)).find((each) => each?.requestId === requestId);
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

  it("changes nothing until the user approves what is sent, by the issue's own name, and then does it once", async () => {
    const [issue] = linear.issues;
    const args = { issue: { id: issue!.id }, state: { name: "Done" } };
    const host = await open([call("UpdateIssue", args), say("Moved.")]);
    const turn = await host.turn("Finish ENG-1");
    const asked = await turn.asked();
    expect(asked.message).toBe(`\`\`\`text\nENG-1 Checkout fails on an expired card\nissue: {"id":"${linear.issues[0]!.id}"}\nstate: {"name":"Done"}\n\`\`\``);
    expect(writes()).toEqual([]);
    await turn.answer(asked.suspensionId, "approve");
    expect((await turn.done()).status).toBe("completed");
    expect(writes()).toEqual([{ tool: "UpdateIssue", args }]);
    expect(issue!.status).toBe("Done");
  });

  it("changes nothing when the user says no", async () => {
    const host = await open([call("PostComment", { body: "Hello", target: { type: "Issue", id: linear.issues[1]!.id } }), say("Fine.")]);
    const turn = await host.turn("Say hello on ENG-2");
    await turn.answer((await turn.asked()).suspensionId, "reject");
    await turn.done();
    expect(host.calls.at(-1)!.prompt).toContain("The user said no");
    expect(writes()).toEqual([]);
  });

  it("shows a comment whole, with nothing hidden in it", async () => {
    const host = await open([call("PostComment", { body: "Fine\u202e\n```\n**now**", target: { type: "Issue", id: linear.issues[1]!.id } }), say("Posted.")]);
    const turn = await host.turn("Comment");
    const asked = await turn.asked();
    expect(asked.message).toBe(`\`\`\`text\nENG-2 Send receipts by email\nbody: Fine\\u{202e}\n\\u{60}\\u{60}\\u{60}\n**now**\ntarget: {"type":"Issue","id":"${linear.issues[1]!.id}"}\n\`\`\``);
    await turn.answer(asked.suspensionId, "reject");
    await turn.done();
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
    expect(asked.message).toContain("A new issue");
    expect(asked.message).toContain("title: Refunds are slow");
    await turn.answer(asked.suspensionId, "approve");
    await turn.done();
    expect(linear.issues.at(-1)).toMatchObject({ identifier: "ENG-5", title: "Refunds are slow" });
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
