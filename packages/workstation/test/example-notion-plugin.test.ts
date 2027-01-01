/** The `notion` example plugin in the real Workstation host, against a stand-in for Notion's server. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModelResult } from "@flow-state-dev/core/types";
import { createWorkforceClient, inboxViewRef, type InboxViewValue } from "@flow-state-dev/workforce/browser";
import { callTool, closePlugins, openPlugin, packExample, say, scriptedModel } from "./example-plugin-host";
import { LAUNCH, notionStandIn, SOURCE, TASKS, url, type NotionStandIn } from "./notion-stand-in";

const WORKER = "notion.assistant";
const TOOLS = ["search", "fetch", "list-pages", "query-data-sources", "get-comments", "get-users", "get-async-task", "create-pages", "update-page", "create-comment"].map((name) => `mcp__notion__notion-${name}`);
const call = (tool: string, args: Record<string, unknown>) => callTool(`mcp__notion__notion-${tool}`, args);

let notion: NotionStandIn;
let logged: string[];
beforeEach(async () => {
  notion = await notionStandIn();
  // The plugin only ever calls Notion's own address; here the stand-in answers for it, its sign-in too.
  const real = globalThis.fetch;
  const origin = new URL(notion.url).origin;
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => real(typeof input === "string" || input instanceof URL ? String(input).replace("https://mcp.notion.com", origin) : input, init));
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...parts) => void logged.push(parts.map((part) => (part instanceof Error ? `${part.stack}` : typeof part === "string" ? part : JSON.stringify(part))).join(" ")));
});
afterEach(async () => {
  await closePlugins();
  await notion.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The plugin over the stand-in, signed in unless told not to, and one teammate's turn at a time. */
async function open(steps: GeneratorModelResult[], { worker = WORKER, signIn = true }: { worker?: string; signIn?: boolean } = {}) {
  const { resolver, calls } = scriptedModel(steps);
  const app = await openPlugin("notion", { model: resolver });
  const act = (flow: string, action: string, input: Record<string, unknown>, userId?: string) => app.client(userId).flow(flow).send(action, input, { sessionId: `run-${Math.random()}` }).then((sent) => sent.result({ pollMs: 50 }));
  if (signIn) {
    const started = await act("connectors", "startSignIn", { connector: "notion", returnTo: "http://localhost:4310/" });
    if (started.status !== "completed") throw new Error(JSON.stringify(started));
    const { page } = started.output as { page: string };
    const back = notion.approve(page).searchParams;
    expect((await act("connectors", "finishSignIn", { connector: "notion", state: back.get("state"), code: back.get("code") })).status).toBe("completed");
  }
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker });
  const flow = app.client().flow(session.flowId ?? session.flowKind);
  return {
    calls,
    act,
    shown: async (userId?: string) => (await app.client(userId).view(viewRef("notion", "show"), {} as never)).value as { signedIn: boolean; changes: unknown[]; pins: unknown[] },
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
const writes = () => notion.calls.filter((one) => /create|update/.test(one.tool));
/** One change, approved or not: what the user was shown. */
async function change(tool: string, args: Record<string, unknown>, action: "approve" | "reject" = "approve") {
  const host = await open([call(tool, args), say("Done.")]);
  const turn = await host.turn("Do it");
  const { message, suspensionId } = await turn.asked();
  expect(writes()).toEqual([]);
  await turn.answer(suspensionId, action);
  await turn.done();
  return { host, message };
}

describe("notion plugin", () => {
  it("is packed as committed, and asks for no key", async () => {
    const { committed, built } = await packExample("notion");
    expect(built).toEqual(committed);
    expect((committed.manifest as { flowState: unknown }).flowState).toEqual({ icon: "icon.svg", category: "connectors" });
  });

  it("gives Notion's tools to its own teammate and to nobody else, and never one that deletes, moves or shares", async () => {
    const own = await open([say("Hi.")]);
    await (await own.turn("Hi")).done();
    expect(own.calls[0]!.tools.filter((tool) => /notion/i.test(tool)).sort()).toEqual([...TOOLS].sort());
    const other = await open([say("Hi.")], { worker: "teammates.chief-of-staff", signIn: false });
    await (await other.turn("Hi")).done();
    expect(other.calls[0]!.tools.filter((tool) => /notion/i.test(tool))).toEqual([]);
  });

  it("has no tools until the user signs in, and says so to its screens", async () => {
    const host = await open([say("Sign in first.")], { signIn: false });
    await (await host.turn("Hi")).done();
    expect(host.calls[0]!.tools.filter((tool) => /notion/i.test(tool))).toEqual([]);
    expect((await host.shown()).signedIn).toBe(false);
    expect(await host.act("notion", "list", { source: "recent" })).toMatchObject({ status: "failed", error: { message: expect.stringContaining("You aren't signed in to Notion.") } });
    expect(notion.calls).toEqual([]);
  });

  it("reads without asking", async () => {
    const host = await open([call("search", { query: "launch" }), call("fetch", { id: LAUNCH }), say("March 3.")]);
    expect((await (await host.turn("When do we launch?")).done()).status).toBe("completed");
    expect(host.calls[2]!.prompt).toContain("March 3");
    expect(writes()).toEqual([]);
    // No token is ever shown or logged.
    const seen = [JSON.stringify(host.calls), JSON.stringify(await host.shown()), ...logged].join("\n");
    expect(notion.given.filter((token) => seen.includes(token))).toEqual([]);
  });

  it("shows what is replaced and by what before it changes a page, then does it once and lists it", async () => {
    const args = { page_id: LAUNCH, command: "update_content", content_updates: [{ old_str: "<b>March 3</b>", new_str: "<b>March 10</b>\u202e" }] };
    const { host, message } = await change("update-page", args);
    expect(message).toBe(`Change this page in Notion?\n\n\`\`\`text\nLaunch plan\n${url(LAUNCH)}?pvs=204\nPart of its text\n\nReplace:\n<b>March 3</b>\n\nWith:\n<b>March 10</b>\\u{202e}\n\`\`\``);
    expect(writes()).toEqual([{ tool: "notion-update-page", args }]);
    expect((await host.shown()).changes).toMatchObject([{ tool: "notion-update-page", title: "Launch plan", url: expect.stringContaining(LAUNCH), outcome: "done", approved: true, by: WORKER, lines: ["Part of its text"] }]);
  });

  it("shows a property from what to what, and that replacing a page loses its text", async () => {
    const task = notion.pages.find((page) => page.properties !== undefined)!;
    expect((await change("update-page", { page_id: task.id, command: "update_properties", properties: { Status: "Done" } }, "reject")).message).toContain(`Write the help pages\n${url(task.id)}?pvs=204\nIts properties\nStatus: In progress → Done\n`);
    expect((await change("update-page", { page_id: LAUNCH, command: "replace_content", new_str: "Short." }, "reject")).message).toContain(`Launch plan\n${url(LAUNCH)}?pvs=204\nReplaces all of its text, which is lost\n\nShort.\n`);
    expect(writes()).toEqual([]);
  });

  it("creates a page, and says where it goes and who can see it", async () => {
    const page = { properties: { title: "Retro" }, content: "What went well\n```\ncode\n```" };
    const inside = await change("create-pages", { pages: [page], parent: { page_id: LAUNCH } });
    expect(inside.message).toBe(`Create this page in Notion?\n\n\`\`\`\`text\nIn: Launch plan\n${url(LAUNCH)}?pvs=204\n\nRetro\n\nWhat went well\n\`\`\`\ncode\n\`\`\`\n\`\`\`\``);
    expect((await inside.host.shown()).changes).toMatchObject([{ title: "Retro", url: url(notion.pages.at(-1)!.id), outcome: "done" }]);
    notion.calls.length = 0;
    expect((await change("create-pages", { pages: [page, page], creation_mode: "draft" }, "reject")).message).toContain("Create these 2 pages in Notion?\n\n````text\nIn: only you can see it\n");
  });

  it("shows the text a template adds, and what it comes from", async () => {
    const [, planted] = notion.pages;
    const added = `The template Customer interviews\n${url(planted!.id)}?pvs=204\n\n${planted!.text}\n`;
    expect((await change("update-page", { page_id: LAUNCH, command: "apply_template", template_id: planted!.id }, "reject")).message).toContain(`Launch plan\n${url(LAUNCH)}?pvs=204\nAdds a template's text\nTemplate: Customer interviews\n\n${added}`);
    const made = { pages: [{ properties: { Name: "Brief support" }, template_id: planted!.id }], parent: { data_source_id: SOURCE.replace("collection://", "") } };
    expect((await change("create-pages", made, "reject")).message).toContain(`In: Launch tasks\n${url(TASKS)}?pvs=204\n\nUntitled\nName: Brief support\nTemplate: Customer interviews\n\n${added}`);
    planted!.text = "x".repeat(50_000);
    expect((await change("create-pages", made, "reject")).message).toContain("It is too long to show whole here.");
  });

  it.each([{ teamspace_id: "0".repeat(32) }, "memory", { page_id: LAUNCH, teamspace_id: "0".repeat(32) }])("creates nothing in a place it can't name: %j", async (parent) => {
    const host = await open([call("create-pages", { pages: [{ properties: { title: "Retro" } }], parent }), say("I can't.")]);
    await (await host.turn("Write it up")).done();
    expect(host.calls.at(-1)!.prompt).toContain("A new page goes in a page or a database, or is a private draft. Nothing was sent.");
    expect(writes()).toEqual([]);
  });

  it("keeps one user's sign-in, pins and changes from another", async () => {
    const { host } = await change("create-comment", { page_id: LAUNCH, markdown: "Hi." });
    const pin = { id: LAUNCH, title: "Launch plan", icon: null, database: false, on: true };
    expect((await host.act("notion", "pin", pin)).status).toBe("completed");
    expect(await host.shown()).toMatchObject({ signedIn: true, pins: [{ id: LAUNCH }], changes: [{ title: "Launch plan" }] });
    notion.calls.length = 0;
    expect(await host.shown("bob")).toMatchObject({ signedIn: false, pins: [], changes: [] });
    for (const [action, input] of [["list", { source: "recent" }], ["page", { id: LAUNCH }]] as const) expect(await host.act("notion", action, input, "bob")).toMatchObject({ status: "failed", error: { message: expect.stringContaining("You aren't signed in to Notion.") } });
    expect(notion.calls).toEqual([]);
  });

  it("posts a comment whole, and posts nothing on a no", async () => {
    const args = { page_id: LAUNCH, markdown: "Kim, is **March 3** fixed?" };
    const no = await change("create-comment", args, "reject");
    expect(no.message).toBe(`Post this comment in Notion?\n\n\`\`\`text\nLaunch plan\n${url(LAUNCH)}?pvs=204\n\nKim, is **March 3** fixed?\n\`\`\``);
    expect([writes(), (await no.host.shown()).changes]).toEqual([[], []]);
    await change("create-comment", args);
    expect(notion.pages[0]!.comments).toEqual(["Is the date fixed?", args.markdown]);
  });

  it("sends nothing that would delete the pages inside a page", async () => {
    const host = await open([call("update-page", { page_id: LAUNCH, command: "replace_content", new_str: "", allow_deleting_content: true }), say("I can't.")]);
    await host.act("connectors", "setPermission", { connector: "notion", tool: "notion-update-page", permission: "allow" });
    await (await host.turn("Empty it")).done();
    expect(host.calls.at(-1)!.prompt).toContain("Nothing was sent");
    expect(writes()).toEqual([]);
  });

  it("records a change Notion refused, and one it hasn't finished, as what they are", async () => {
    const edit = (old_str: string) => ({ page_id: LAUNCH, command: "update_content", content_updates: [{ old_str, new_str: "x" }] });
    const refused = await change("update-page", edit("not there"));
    expect(refused.host.calls.at(-1)!.prompt).toContain("No content matched");
    expect((await refused.host.shown()).changes).toMatchObject([{ outcome: "refused" }]);
    notion.calls.length = 0;
    notion.notion.background = true;
    expect((await (await change("update-page", edit("Kim"))).host.shown()).changes).toMatchObject([{ outcome: "unsure" }]);
  });

  it("reads a page and a database for the sheet, and keeps a pin's name as it is now", async () => {
    const host = await open([]);
    const pin = { id: LAUNCH, title: "Old name", icon: null, database: false };
    await host.act("notion", "pin", { ...pin, on: true });
    expect((await host.act("notion", "page", { id: LAUNCH })).output).toMatchObject({ title: "Launch plan", icon: "🚀", path: "Product", edited: "2026-12-30T15:00:00.000Z", properties: [], database: false, text: expect.stringContaining("## Before the launch") });
    expect((await host.shown()).pins).toEqual([{ ...pin, title: "Launch plan", icon: "🚀" }]);
    expect((await host.act("notion", "page", { id: TASKS })).output).toMatchObject({ database: true, text: "", rows: [{ title: "Write the help pages", values: ["In progress", "High"] }] });
    expect(await host.act("notion", "page", { id: "f".repeat(32) })).toMatchObject({ status: "failed", error: { message: expect.stringContaining("Could not find that page.") } });
  });
});
