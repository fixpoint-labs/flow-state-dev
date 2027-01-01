/** The `linear` example plugin in the real Workstation host, against a stand-in for Linear's server. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { createWorkforceClient, inboxViewRef, type InboxViewValue } from "@flow-state-dev/workforce/browser";
import { callTool, closePlugins, openPlugin, packExample, say, scriptedModel } from "./example-plugin-host";
import { CYCLE, KIM, linearStandIn, more, PLANTED, PROJECT, type StandIn } from "./linear-stand-in";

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
    /** What the cards of the conversation were given, by the card's name. */
    cards: async () => {
      const { items } = (await app.client().sessions.state(session.id, { includeItems: true } as never)) as unknown as { items: { type: string; dataType?: string; value?: any }[] };
      return items.flatMap((item) => (item.dataType?.startsWith("linear:") ? [{ card: item.dataType.slice(7), ...item.value }] : []));
    },
    run: (action: string, input: Record<string, unknown>) => app.client().flow("linear").send(action, input, { sessionId: `run-${action}` }).then((sent) => sent.result({ pollMs: 50 })),
    permit: (tool: string, permission: string) => app.client().flow("connectors").send("setPermission", { connector: "linear", tool, permission }, { sessionId: "run-permit" }).then((sent) => sent.result({ pollMs: 50 })),
    items: async () => JSON.stringify(await app.client().sessions.state(session.id, { includeItems: true } as never)),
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

  it("makes a change without asking only once the user turned that off, only of that kind, and asks again once it is back on", async () => {
    const start = (title: string) => call("CreateIssue", { team: { key: "ENG" }, title });
    const comment = call("PostComment", { body: "Hello", target: { type: "Issue", id: linear.issues[1]!.id } });
    const host = await open([start("First"), say("Made."), comment, say("Fine."), start("Second"), say("Fine.")]);
    await host.permit("CreateIssue", "allow");
    await (await host.turn("File it")).done();
    expect(linear.issues.at(-1)!.title).toBe("First");
    expect((await host.shown()).changes).toMatchObject([{ tool: "CreateIssue", issue: "ENG-5", approved: false, outcome: "done" }]);
    const other = await host.turn("Comment");
    await other.answer((await other.asked()).suspensionId, "reject");
    await other.done();
    expect(linear.issues[1]!.comments).toEqual([]);
    await host.permit("CreateIssue", "ask");
    const again = await host.turn("File another");
    await again.answer((await again.asked()).suspensionId, "reject");
    await again.done();
    expect(linear.issues).toHaveLength(5);
  });

  it("holds to a no, though the user let such changes through while it was waiting", async () => {
    const host = await open([call("PostComment", { body: "Hello", target: { type: "Issue", id: linear.issues[1]!.id } }), say("Fine.")]);
    const turn = await host.turn("Comment");
    const { suspensionId } = await turn.asked();
    await host.permit("PostComment", "allow");
    await turn.answer(suspensionId, "reject");
    await turn.done();
    expect(host.calls.at(-1)!.prompt).toContain("The user said no");
    expect(writes()).toEqual([]);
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
    expect(host.calls.at(-1)!.prompt).toContain("may or may not have been done");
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

  it("asks about an issue named by its number once, and sends Linear its id", async () => {
    const [first, second] = linear.issues;
    const host = await open([
      call("PostComment", { body: "Hello", target: { type: "Issue", id: "ENG-2" } }),
      call("UpdateIssue", { issue: { id: "ENG-1" }, state: { type: "started" }, issueRelations: [{ isBlockedBy: "ENG-2" }] }),
      say("Both done."),
    ]);
    const turn = await host.turn("Start ENG-1 and tell ENG-2");
    const comment = await turn.asked();
    await turn.answer(comment.suspensionId, "approve");
    const update = await turn.asked(comment.suspensionId);
    expect(update.message).toContain('Issue relations: [{"isBlockedBy":"ENG-2"}]');
    await turn.answer(update.suspensionId, "approve");
    await turn.done();
    expect(writes().map((one) => one.args)).toEqual([
      { body: "Hello", target: { type: "Issue", id: second!.id } },
      { issue: { id: first!.id }, state: { type: "started" }, issueRelations: [{ isBlockedBy: second!.id }] },
    ]);
    // What Linear answered, not the words of the request.
    expect((await host.shown()).changes).toMatchObject([{ outcome: "done", lines: expect.arrayContaining(["State: Todo → In Progress"]) }, { outcome: "done" }]);
  });

  it("never asks about a change Linear would refuse for a team, an id or an issue that isn't there, and says what to put right", async () => {
    const id = linear.issues[0]!.id;
    const tries: [string, Record<string, unknown>, string][] = [
      ["CreateIssue", { title: "No team" }, "name the team"],
      ["UpdateIssue", { issue: { id }, assignee: { id: "Kim" } }, "isn't an id"],
      ["PostComment", { body: "Hi", target: { type: "Issue", id: "ENG-99" } }, "has no issue ENG-99"],
      ["UpdateIssue", { issue: { id: `${id.slice(0, -1)}9` }, title: "x" }, "has no issue with that id"],
    ];
    const host = await open([...tries.map(([tool, args]) => call(tool, args)), say("I need the team.")]);
    await (await host.turn("Do all four")).done();
    tries.forEach(([, , words], i) => expect(host.calls[i + 1]!.prompt).toContain(words));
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

  it("has no tools while Linear refuses the key, tries again once a minute has passed, and never shows or logs the key", async () => {
    linear.set.refuse = true; // Its answer repeats the key, as a careless server might.
    const host = await open([say("No tools."), call("GetCurrentUser", {}), say("Yes.")]);
    await (await host.turn("Hi")).done();
    expect(host.calls[0]!.tools.filter((tool) => /linear/i.test(tool))).toEqual([]);
    linear.set.refuse = false;
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 61_000); // A failed connection is left alone for a minute.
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

  const MINE = { view: { type: "All" }, filter: { assignee: { $is: "current" }, statusType: { $not: ["completed", "canceled", "duplicate"] } } };

  it("draws a list as a card with every page of it, and tells the model what the card holds", async () => {
    linear.issues.push(...more(120, (n) => ({ priority: n === 0 ? "Urgent" : "High" })));
    const host = await open([call("ListIssues", { ...MINE, limit: 25, card: { title: "Assigned to you", groupBy: "priority" } }), say("Start with ENG-100.")]);
    await (await host.turn("What's mine?")).done();
    const [card, ...others] = await host.cards();
    expect(others).toEqual([]);
    expect(card).toMatchObject({ card: "issues", title: "Assigned to you", groupBy: "priority", layout: "list", more: false, query: MINE });
    expect(card.issues).toHaveLength(121); // ENG-1 too: 121 issues are three pages.
    expect(card.issues[0]).toMatchObject({ id: "ENG-1", title: "Checkout fails on an expired card", status: "Todo", type: "unstarted", priority: "High", assignee: "Sam Rivera" });
    expect(host.calls[1]!.prompt).toContain("121.");
    expect(host.calls[1]!.prompt).toContain("Urgent 1");
    // The card asks the same again.
    linear.issues.splice(4, 100);
    expect(((await host.run("list", { query: card.query, first: null })).output as { issues: unknown[] }).issues).toHaveLength(21);
  });

  it("says a list is cut when Linear has more than a card holds, and not when the user asked for a few", async () => {
    linear.issues.push(...more(400));
    const host = await open([call("ListIssues", { ...MINE, card: { title: "All", groupBy: "none" } }), call("ListIssues", { ...MINE, card: { title: "Five", groupBy: "none", first: 5 } }), say("Done.")]);
    await (await host.turn("Show them")).done();
    expect((await host.cards()).map((card) => [card.issues.length, card.more])).toEqual([[300, true], [5, false]]);
    expect(host.calls[1]!.prompt).toContain("more in Linear that weren't read");
  });

  it("draws nothing for what the assistant looks up for itself, and passes on why Linear refused", async () => {
    const host = await open([call("ListIssues", { ...MINE, card: null }), call("RetrieveEntities", { entities: [{ type: "Issue", id: "ENG-1" }], card: false }), call("ListIssues", { view: { type: "Nope" }, card: { title: "x", groupBy: "none" } }), say("Hm.")]);
    await (await host.turn("Look")).done();
    expect(await host.cards()).toEqual([]);
    expect(host.calls[1]!.prompt).toContain("ENG-1");
    expect(host.calls[3]!.prompt).toContain("Input validation error");
  });

  it("draws one issue with what hangs together with it, read from Linear and not from the model's own pick of fields", async () => {
    linear.issues.push(...more(2, (n) => ({ parent: "ENG-2", ...(n === 0 ? { status: "Done", statusType: "completed" } : { blockedBy: "ENG-1" }) })));
    linear.issues[1]!.comments.push({ by: "Kim Osei", text: "Copy is ready." });
    const host = await open([call("RetrieveEntities", { entities: [{ type: "Issue", id: "ENG-2" }], selectByType: { Issue: { title: true } }, card: true }), say("Half done.")]);
    await (await host.turn("Show ENG-2")).done();
    expect(await host.cards()).toMatchObject([
      { card: "issue", id: "ENG-2", description: "Customers ask for them.", subs: [{ id: "ENG-100", type: "completed" }, { id: "ENG-101" }], pulls: [{ number: 482, status: "open" }], history: [{ actor: "Kim Osei", text: "Copy is ready." }, { text: "Assigned to Kim Osei" }] },
    ]);
    expect((await host.run("issue", { id: "ENG-101" })).output).toMatchObject({ parent: { id: "ENG-2" }, relations: [{ kind: "Blocked by", id: "ENG-1" }] });
    expect(await host.run("issue", { id: "ENG-999" })).toMatchObject({ status: "failed" });
  });

  it("counts a project over all its issues, leaves canceled ones out, and names those worth a look", async () => {
    const old = new Date(Date.now() - 20 * 86_400_000).toISOString();
    linear.issues.push(
      ...more(70, (n) => ({
        project: true,
        cycle: n < 3,
        ...(n < 30 ? { status: "Done", statusType: "completed" } : n < 40 ? { status: "Canceled", statusType: "canceled" } : {}),
        ...(n === 50 ? { dueDate: "2026-01-02" } : n === 51 ? { priority: "Urgent" } : n === 52 ? { status: "In Progress", statusType: "started", updatedAt: old } : {}),
      })),
    );
    const host = await open([call("RetrieveEntities", { entities: [{ type: "Project", id: "P-ENG-1" }, { type: "Cycle", id: CYCLE.id }], card: true }), say("At risk.")]);
    await (await host.turn("How is Payments?")).done();
    const cards = await host.cards();
    expect(cards.find((card) => card.type === "Project")).toMatchObject({
      card: "progress", name: PROJECT.name, health: "atRisk", lead: "Kim Osei", done: 30, total: 60, dropped: 10, more: false,
      looks: [{ id: "ENG-150", why: "Overdue" }, { id: "ENG-151", why: "Urgent, not started" }, { id: "ENG-152", why: "Quiet for 20 days" }],
    });
    expect(cards.find((card) => card.type === "Cycle")).toMatchObject({ name: "Cycle 12", done: 3, total: 3, looks: [] });
    expect(host.calls[1]!.prompt).toContain("30 of 60 done");
  });

  it("draws what happened, with names in place of Linear's markup, and one line for a change it made", async () => {
    const host = await open([call("QueryIssueActivity", { issues: [{ id: "ENG-1" }, { id: "ENG-2" }], card: true }), call("UpdateIssue", { issue: { id: linear.issues[0]!.id }, state: { name: "Done" } }), say("Done.")]);
    const turn = await host.turn("What happened? Then finish ENG-1");
    await turn.answer((await turn.asked()).suspensionId, "approve");
    await turn.done();
    const cards = await host.cards();
    expect(cards.map((card) => card.card)).toEqual(["activity", "change"]);
    expect(cards[0].entries).toMatchObject([{ issue: "ENG-1", actor: "Kim Osei", text: "Seen twice this week." }, { text: "Assigned to Kim Osei" }, { issue: "ENG-2" }]);
    expect(cards[1]).toMatchObject({ issue: "ENG-1", outcome: "done", lines: ["State: Todo → Done"] });
  });
});
