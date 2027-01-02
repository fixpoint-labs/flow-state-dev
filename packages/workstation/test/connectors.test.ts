/** A connector in the real Workstation host: each tool held to what the user set, over a stand-in service. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient, viewRef } from "@flow-state-dev/client";
import { DEFAULT_ORG_ID, defineFlow, defineKit, defineMixin, generator, handler, type KitInstance } from "@flow-state-dev/core";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import type { GeneratorModelResult } from "@flow-state-dev/core/types";
import { createInProcessFetch, runAction } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { createInboxClient } from "@flow-state-dev/orchestration/inbox";
import { connectors, defineConnector, type ConnectorOptions, type ConnectorView } from "@flow-state-dev/tools/connectors";
import { workforce } from "@flow-state-dev/workforce/kit";
import { createWorkforceClient, inboxViewRef, type InboxViewValue } from "@flow-state-dev/workforce/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { openWorkstation } from "../host.mts";
import { callTool, say, scriptedModel } from "./example-plugin-host";
import { mcpSignInStandIn, mcpStandIn, type StandIn } from "./mcp-stand-in";

const KEY = "notes_key_0123456789";
const KEEPER = "keeper";
const cleanups: (() => unknown)[] = [];
let notes: StandIn;
beforeEach(async () => {
  notes = await mcpStandIn(KEY);
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  await notes.close();
});

const call = (tool: string, args: Record<string, unknown> = {}) => callTool(`mcp__notes__${tool}`, args);

/** Workstation with the notes connector, and a worker of its own that picks it. */
async function open(steps: GeneratorModelResult[], { key = KEY, tools, signIn, address }: { key?: string | null; tools?: ConnectorOptions["tools"]; signIn?: string; address?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), "workstation-connectors-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  const scope = join(root, ".flow-state");
  const worker = join(scope, "workforce/org/workers", KEEPER);
  mkdirSync(worker, { recursive: true });
  writeFileSync(join(worker, "WORKER.md"), "---\nname: Keeper\ndescription: Keeps the notes.\nmixins:\n  notes: [tools]\n---\n\nYou keep the notes.\n");

  const notesConnector = defineConnector({
    name: "notes",
    title: "Notes",
    signIn: signIn !== undefined,
    server: signIn !== undefined ? { type: "http", url: signIn } : key === null ? undefined : { type: "http", url: notes.url, headers: { Authorization: `Bearer ${key}` } },
    ...(tools === undefined ? {} : { tools }),
  });
  const plugin = defineKit({
    name: "notes-plugin",
    requires: [workforce, connectors],
    contributes: () => ({ [workforce.slots.uses]: [notesConnector.mixin], [connectors.slots.connectors]: { notes: notesConnector } }),
    install: () => ({ flows: [] }),
  });
  const { resolver, calls } = scriptedModel(steps);
  const app = await openWorkstation({
    store: join(root, "workstation.sqlite"),
    model: "openai/gpt-6-luna",
    userId: "alice",
    user: (context) => context.request?.headers.get("x-test-user") ?? "alice",
    workdir: root,
    runsRoot: join(root, "runs"),
    scriptedHarnessStepMs: 50,
    modelResolver: resolver,
    folders: { scopes: [{ path: scope, scope: "folder" }], trusted: (path) => path === scope },
    kits: [plugin() as KitInstance],
    ...(address === undefined ? {} : { address }),
  });
  cleanups.push(() => (app as unknown as { dispose: () => Promise<void> }).dispose());
  const fetcher = createInProcessFetch(app as never) as unknown as typeof fetch;
  const clientOf = (userId = "alice") =>
    createClient({
      userId,
      baseUrl: "",
      fetcher: (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("x-test-user", userId);
        return fetcher(input, { ...init, headers });
      },
    });
  const client = clientOf();
  const people = createWorkforceClient(client);
  const inbox = createInboxClient(client);
  const shown = async (userId?: string) => (await clientOf(userId).view(viewRef<ConnectorView>("connectors", "show"), { connector: "notes" })).value!;
  return {
    calls,
    shown,
    /** The settings view once it says `status`: what a page that keeps reading it sees. */
    settled: (status: string) =>
      expect.poll(async () => (await shown()).status, { timeout: 10_000 }).toBe(status).then(() => shown()),
    act: async (action: string, input: Record<string, unknown>, userId?: string) => {
      const as = clientOf(userId);
      const { id } = await as.flow("connectors").send(action, input, { sessionId: oneOffSessionId() });
      return as.flow("connectors").request(id).result({ pollMs: 50 });
    },
    permit: async function (tool: string, permission: string) {
      expect((await this.act("setPermission", { connector: "notes", tool, permission })).status).toBe("completed");
    },
    turn: async (message: string, worker = KEEPER) => {
      const session = await people.ensureWorkerSession({ worker });
      const { requestId } = await people.send(session.id, message);
      return { done: () => client.flow(session.flowId ?? session.flowKind).request(requestId).result({ pollMs: 50 }) };
    },
    /** The one thing that waits on the user, once something does, other than `after`. */
    asked: async (after?: string) => {
      const waiting = async () => ((await client.view(inboxViewRef, {})).value as InboxViewValue).items.flatMap((item) => item.holds).find((hold) => hold.id !== after);
      await expect.poll(waiting, { timeout: 15_000, interval: 100 }).toBeDefined();
      return (await waiting())!;
    },
    answer: (hold: Parameters<typeof inbox.answerOne>[0], approved: boolean) => inbox.answerOne(hold, { approved }),
  };
}

const notesAlone = () => {
  const connector = defineConnector({ name: "notes", title: "Notes", server: { type: "http", url: notes.url, headers: { Authorization: `Bearer ${KEY}` } }, tools: { list_notes: {}, add_note: { permission: "allow" } } });
  cleanups.push(() => connector.server!.close());
  return connector;
};
/** One turn of a flow that retries its tools, with the connector's tools and a `wait` that does nothing. */
async function runAlone(steps: GeneratorModelResult[], connector = notesAlone()) {
  const { resolver, calls } = scriptedModel(steps);
  const wait = handler({ name: "wait", description: "Waits.", inputSchema: z.object({}), execute: () => "waited" });
  const chat = generator({ name: "chat", inputSchema: z.any(), model: "scripted", prompt: "Keep the notes.", uses: [defineMixin({ name: "wait", presets: { tools: { tools: [wait] }, default: ["tools"] } }), connector.mixin.with({ tools: true } as never)] });
  const result = await runAction({
    orgId: DEFAULT_ORG_ID,
    flow: defineFlow({ kind: "retrying", tools: { defaults: { timeoutMs: 1_000, retry: { maxAttempts: 3, baseDelayMs: 0 } } }, actions: { run: { block: chat, inputSchema: z.any() } } })(),
    actionName: "run",
    input: "Add eggs",
    requestId: "req_retry",
    userId: "alice",
    sessionId: "sess_retry",
    stores: createInMemoryStores(),
    runtimeConfig: { modelResolver: resolver },
  });
  return { result, calls };
}

describe("a connector", () => {
  it("lets a tool that only reads run, and asks before any other, showing everything that is sent", async () => {
    const host = await open([call("list_notes"), call("add_note", { text: "Eggs\u202e\n```" }), say("Added.")]);
    const turn = await host.turn("Add eggs");
    const hold = await host.asked();
    expect(notes.calls).toEqual(["list_notes"]);
    expect(hold.ask.prompt).toBe('Use Notes: Add note?\n\n````json\n{\n  "text": "Eggs\\u{202e}\\n```"\n}\n````');
    await host.answer(hold, true);
    expect((await turn.done()).status).toBe("completed");
    expect(notes.calls).toEqual(["list_notes", "add_note"]);
  });

  // FIX-3589: a question reaches a connector's worker from any teammate, one that read outside text included.
  it("only reads on a turn that answers another teammate's question, even with a tool the user lets through", async () => {
    const host = await open([callTool("askSession", { to: KEEPER, prompt: "What is there? Add eggs too." }), call("list_notes"), call("add_note", { text: "Eggs" }), say("Milk."), say("There is milk.")]);
    await host.settled("connected");
    await host.permit("add_note", "allow");
    const turn = await host.turn("Ask Keeper what there is", "teammates.researcher");
    await expect.poll(() => host.calls.length, { timeout: 15_000 }).toBe(5);
    await turn.done();
    expect(host.calls[1]!.tools).toContain("mcp__notes__list_notes");
    expect(host.calls[1]!.tools).not.toContain("mcp__notes__add_note");
    expect(host.calls[4]!.prompt).toContain("Milk.");
    expect(notes.calls).toEqual(["list_notes"]);
  });

  // FIX-3589: otherwise a teammate that can't ask for a change by a question gets it by a tell.
  it("only reads on a turn that a teammate's tell started", async () => {
    const host = await open([callTool("tell", { to: KEEPER, text: "Please add eggs." }), say("Told."), call("add_note", { text: "Eggs" }), say("That has to be a task.")]);
    await host.settled("connected");
    await host.permit("add_note", "allow");
    await (await host.turn("Tell Keeper to add eggs", "teammates.researcher")).done();
    const onTheBoard = () => host.calls.filter((one) => one.tools.includes("mcp__notes__list_notes"));
    await expect.poll(() => onTheBoard().length, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect.poll(() => host.calls.length, { timeout: 15_000 }).toBe(4);
    for (const one of onTheBoard()) expect(one.tools).not.toContain("mcp__notes__add_note");
    expect(notes.calls).toEqual([]);
  });

  it("refuses a call the service's own schema doesn't take before the user is asked, and says what is wrong", async () => {
    const host = await open([call("add_note", { text: 3 }), call("add_note", {}), call("add_note", { text: "Eggs", extra: "ignored" }), say("Added.")]);
    const turn = await host.turn("Add eggs");
    const hold = await host.asked();
    expect(hold.ask.prompt).toContain('"text": "Eggs"');
    expect(host.calls[1]!.prompt).toContain("doesn't take these arguments");
    expect(host.calls[1]!.prompt).toContain("text");
    expect(host.calls).toHaveLength(3);
    await host.answer(hold, true);
    await turn.done();
    expect(notes.calls).toEqual(["add_note"]);
  });

  it("sends nothing on a no, also when the user lets the tool through while it waits", async () => {
    const host = await open([call("add_note", { text: "Eggs" }), say("Fine.")]);
    const turn = await host.turn("Add eggs");
    const hold = await host.asked();
    await host.permit("add_note", "allow");
    await host.answer(hold, false);
    await turn.done();
    expect(host.calls.at(-1)!.prompt).toContain("The user said no");
    expect(notes.calls).toEqual([]);
  });

  it("carries out a yes that follows a no in the same turn", async () => {
    const host = await open([call("add_note", { text: "Eggs" }), call("add_note", { text: "Bread" }), say("Added bread.")]);
    const turn = await host.turn("Add something");
    const first = await host.asked();
    await host.answer(first, false);
    await host.answer(await host.asked(first.id), true);
    await turn.done();
    expect(notes.notes).toEqual(["Milk", "Bread"]);
    expect(host.calls).toHaveLength(3);
  });

  it("holds each tool to what the user set for it, from the next call and for that user alone", async () => {
    const host = await open([call("add_note", { text: "Eggs" }), say("Added."), call("list_notes"), say("Read."), say("Hi.")]);
    const defaults = await host.settled("connected");
    expect(defaults.tools.map(({ name, title, readOnly, permission }) => [name, title, readOnly, permission])).toEqual([
      ["list_notes", "List notes", true, "allow"],
      ["add_note", "Add a note", false, "ask"],
      ["delete_note", "Delete note", false, "ask"],
    ]);
    await host.permit("add_note", "allow");
    await host.permit("list_notes", "ask");
    await host.permit("delete_note", "off");
    expect((await host.shown()).tools.map((tool) => tool.permission)).toEqual(["ask", "allow", "off"]);
    expect((await host.shown("bob")).tools.map((tool) => tool.permission)).toEqual(["allow", "ask", "ask"]);
    await (await host.turn("Add eggs")).done();
    expect(notes.notes).toEqual(["Milk", "Eggs"]);
    expect(host.calls[0]!.tools.filter((tool) => tool.startsWith("mcp__notes"))).toEqual(["mcp__notes__add_note", "mcp__notes__list_notes"]);
    const reading = await host.turn("Read them");
    await host.answer(await host.asked(), true);
    await reading.done();
    expect(notes.calls).toEqual(["add_note", "list_notes"]);
  });

  it("keeps the author's defaults, tools and own approval and call, and still asks before them", async () => {
    const host = await open([call("add_note", { text: "Eggs", why: "Breakfast" }), say("Done.")], {
      tools: {
        list_notes: { permission: "off" },
        add_note: {
          prompt: ({ text, why }) => `Add ${String(text)}, for ${String(why)}?`,
          inputSchema: (own) => ({ ...own, properties: { ...(own.properties as object), why: { type: "string" } } }),
          run: async ({ why: _why, ...args }, { send, approved }) => ({ approved, answer: await send(args) }),
        },
      },
    });
    expect((await host.settled("connected")).tools.map((tool) => [tool.name, tool.permission])).toEqual([["list_notes", "off"], ["add_note", "ask"]]);
    const turn = await host.turn("Add eggs");
    const hold = await host.asked();
    expect(hold.ask.prompt).toBe("Add Eggs, for Breakfast?");
    expect(notes.calls).toEqual([]);
    await host.answer(hold, true);
    await turn.done();
    expect(notes.calls).toEqual(["add_note"]);
    expect(host.calls.at(-1)!.prompt).toContain('"approved":true');
  });

  it("gives its tools to the worker that picks them and to no other", async () => {
    const host = await open([say("Hi.")]);
    await (await host.turn("Hi", "teammates.writer")).done();
    expect(host.calls[0]!.tools.filter((tool) => tool.includes("notes"))).toEqual([]);
  });

  it("takes the answer to a task's approval, for a worker that was handed the work", async () => {
    const host = await open([callTool("createTask", { title: "Add eggs", goal: "Add eggs to the notes", assignee: KEEPER }), say("Asked Keeper."), call("add_note", { text: "Eggs" }), say("Added."), say("It is added.")]);
    await (await host.turn("Put eggs on the notes", "teammates.chief-of-staff")).done();
    const hold = await host.asked();
    expect(hold.ask.kind).toBe("approval");
    expect(hold.unanswerable).toBeNull();
    expect(notes.calls).toEqual([]);
    await host.answer(hold, true);
    await expect.poll(() => notes.notes, { timeout: 15_000 }).toEqual(["Milk", "Eggs"]);
  });

  it("says a change may have been made when its answer is lost, and sends it once", async () => {
    const host = await open([call("list_notes"), call("add_note", { text: "Eggs" }), say("Not sure.")]);
    await host.settled("connected");
    await host.permit("add_note", "allow");
    await host.permit("list_notes", "off");
    notes.set.silent = true;
    await (await host.turn("Add eggs")).done();
    expect(host.calls.at(-1)!.prompt).toContain("may or may not have been done");
    expect(notes.calls).toEqual(["add_note"]);
  });

  it("refuses a tool the user turned off while the turn was already running", async () => {
    const host = await open([call("list_notes"), call("add_note", { text: "Eggs" }), say("Fine.")]);
    await host.settled("connected");
    await host.permit("add_note", "allow");
    notes.set.during = () => host.permit("add_note", "off");
    await (await host.turn("Add eggs")).done();
    expect(host.calls.at(-1)!.prompt).toContain("turned this tool of Notes off");
    expect(notes.calls).toEqual(["list_notes"]);
  });

  it("still takes the answer to a call the user was asked about, once its tool is off", async () => {
    const host = await open([call("add_note", { text: "Eggs" }), call("add_note", { text: "Bread" }), say("Added eggs.")]);
    const turn = await host.turn("Add eggs, then bread");
    const hold = await host.asked();
    await host.permit("add_note", "off");
    await host.answer(hold, true);
    expect((await turn.done()).status).toBe("completed");
    expect(notes.notes).toEqual(["Milk", "Eggs"]);
  });

  it("no longer gives a tool that is off once its call was answered, also when that call failed", async () => {
    const host = await open([call("list_notes"), say("It failed."), say("Hi.")]);
    await host.settled("connected");
    await host.permit("list_notes", "ask");
    const turn = await host.turn("Read them");
    const hold = await host.asked();
    await host.permit("list_notes", "off");
    notes.set.silent = true;
    await host.answer(hold, true);
    await turn.done();
    await (await host.turn("Hi")).done();
    expect(notes.calls).toEqual(["list_notes"]);
    expect(host.calls.at(-1)!.tools.filter((tool) => tool.startsWith("mcp__notes"))).toEqual(["mcp__notes__add_note", "mcp__notes__delete_note"]);
  });

  it.each(["silent", "slow"] as const)("sends a change once in a flow that retries its tools, when the service goes %s", async (how) => {
    notes.set[how] = true;
    const { result, calls } = await runAlone([call("add_note", { text: "Eggs" }), say("Not sure.")]);
    expect(result.error).toBeUndefined();
    expect(calls).toHaveLength(2);
    expect(notes.calls).toEqual(["add_note"]);
  });

  it("tries a service that can't be reached once in a turn, however many steps the turn has", async () => {
    notes.set.refuse = true;
    const warned = vi.spyOn(console, "warn");
    cleanups.push(() => warned.mockRestore());
    const { result, calls } = await runAlone([callTool("wait", {}), callTool("wait", {}), say("It can't be reached.")]);
    expect(result.error).toBeUndefined();
    expect(calls).toHaveLength(3);
    expect(warned.mock.calls.filter(([line]) => String(line).includes("Failed to connect"))).toHaveLength(1);
  });

  it("tries again by itself in a later turn, once a minute has passed", async () => {
    notes.set.refuse = true;
    const connector = notesAlone();
    await runAlone([say("It can't be reached.")], connector);
    notes.set.refuse = false;
    const soon = await runAlone([say("Still not.")], connector);
    expect(soon.calls[0]!.tools).not.toContain("mcp__notes__add_note");
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 61_000);
    cleanups.push(() => vi.restoreAllMocks());
    const later = await runAlone([say("Hi.")], connector);
    expect(later.calls[0]!.tools).toContain("mcp__notes__add_note");
  });

  it("says what is wrong with no key or a refused one, never the key, and connects on Try again", async () => {
    const none = await open([say("Hi.")], { key: null });
    expect(await none.shown()).toMatchObject({ status: "no-key", tools: [] });
    await (await none.turn("Hi")).done();
    expect(none.calls[0]!.tools.filter((tool) => tool.includes("notes"))).toEqual([]);

    notes.set.refuse = true;
    const host = await open([]);
    const failed = await host.settled("failed");
    expect(failed).toMatchObject({ problem: "Notes didn't accept the key.", tools: [] });
    notes.set.refuse = false;
    // Reading it again doesn't knock on the service again.
    expect((await host.shown()).status).toBe("failed");
    expect(await host.act("connect", { connector: "notes" })).toMatchObject({ status: "completed", output: { problem: null } });
    expect((await host.shown()).tools).toHaveLength(3);
  });
});

describe("a connector the user signs in to", () => {
  const BACK = "http://localhost:4310/";
  let service: Awaited<ReturnType<typeof mcpSignInStandIn>>;
  beforeEach(async () => {
    service = await mcpSignInStandIn();
    cleanups.push(() => service.close());
  });
  type Host = Awaited<ReturnType<typeof open>>;
  const start = async (host: Host, returnTo = BACK, userId?: string) => host.act("startSignIn", { connector: "notes", returnTo }, userId);
  const answerOf = (ended: Awaited<ReturnType<typeof start>>) => {
    const { searchParams } = service.approve((ended.output as { page: string }).page);
    return { connector: "notes", state: searchParams.get("state")!, code: searchParams.get("code")! };
  };
  const signIn = async (host: Host) => {
    expect((await host.act("finishSignIn", answerOf(await start(host)))).status).toBe("completed");
    // As the page does once it finds the connection down.
    expect((await host.shown()).status).toBe("connecting");
    await host.act("connect", { connector: "notes" });
    return host.settled("connected");
  };

  it("has no tools until the user signs in, then works as that user and no other", async () => {
    const host = await open([say("Hi."), call("list_notes"), say("Milk.")], { signIn: service.url });
    expect(await host.shown()).toMatchObject({ status: "signed-out", signsIn: true, tools: [] });
    await (await host.turn("Hi")).done();
    expect(host.calls[0]!.tools.filter((tool) => tool.includes("notes"))).toEqual([]);
    // Nothing was asked of the service for someone who never signed in.
    expect(service.clients.size).toBe(0);
    expect((await signIn(host)).tools).toHaveLength(3);
    await (await host.turn("Read them")).done();
    expect(service.calls).toEqual(["list_notes"]);
    expect((await host.shown("bob")).status).toBe("signed-out");
  });

  it("takes back only the sign-in this user started, once", async () => {
    const host = await open([], { signIn: service.url });
    const answer = answerOf(await start(host));
    expect((await host.act("finishSignIn", answer, "bob")).status).toBe("failed");
    expect((await host.act("finishSignIn", { ...answer, state: "notes.other" })).status).toBe("failed");
    expect((await host.shown()).status).toBe("signed-out");
    expect((await host.act("finishSignIn", answer)).status).toBe("completed");
    expect((await host.act("finishSignIn", answer)).status).toBe("failed");
    expect((await host.act("connect", { connector: "notes" })).output).toEqual({ problem: null });
    expect((await host.settled("connected")).tools).toHaveLength(3);
  });

  it("registers again for another address, and keeps what is held until the new sign-in ends", async () => {
    const host = await open([call("list_notes"), say("Milk.")], { signIn: service.url });
    await signIn(host);
    await start(host);
    expect(service.clients.size).toBe(1);
    await start(host, "http://127.0.0.1:5000/");
    expect([...service.clients.values()]).toEqual([[BACK], ["http://127.0.0.1:5000/"]]);
    service.live.access.clear();
    await (await host.turn("Read them")).done();
    expect(service.calls).toEqual(["list_notes"]);
  });

  it("renews a sign-in that ran out, and asks for a new one only when the service refuses that", async () => {
    const warned = vi.spyOn(console, "warn");
    cleanups.push(() => warned.mockRestore());
    const host = await open([call("list_notes"), say("Milk."), call("list_notes"), say("No."), call("list_notes"), say("Milk."), call("list_notes"), say("No.")], { signIn: service.url });
    await signIn(host);
    const read = async () => (await host.turn("Read them")).done();
    service.live.access.clear();
    await read();
    expect([service.auth.renewals, service.calls.length]).toEqual([1, 1]);
    // The service is down for a moment: what is held is still good after.
    service.live.access.clear();
    service.auth.down = true;
    await read();
    expect((await host.shown()).status).not.toBe("signed-out");
    service.auth.down = false;
    await read();
    expect([service.auth.renewals, service.calls.length]).toEqual([2, 2]);
    service.live.access.clear();
    service.live.refresh.clear();
    await read();
    expect((await host.shown()).status).toBe("signed-out");
    // No token is shown to a model, a page or the log.
    const seen = JSON.stringify([host.calls, await host.shown(), warned.mock.calls]);
    expect(service.given.filter((token) => seen.includes(token))).toEqual([]);
  });

  it.each(["a page looks", "another request ends"])("keeps a renewed sign-in when %s while the service asks for it", async (meanwhile) => {
    const host = await open([call("list_notes"), say("Milk."), call("list_notes"), say("Milk.")], { signIn: service.url });
    await signIn(host);
    service.live.access.clear();
    service.set.refusing = () => (meanwhile === "a page looks" ? host.shown() : host.act("connect", { connector: "notes" }));
    await (await host.turn("Read them")).done();
    service.set.refusing = undefined;
    await (await host.turn("Read them")).done();
    // The second read uses what the first one renewed: lost, it would have been renewed again, or refused.
    expect([service.auth.renewals, service.calls.length]).toEqual([1, 2]);
  });

  it("forgets what is held on a sign-out", async () => {
    const host = await open([say("Hi.")], { signIn: service.url });
    await signIn(host);
    expect((await host.act("signOut", { connector: "notes" })).status).toBe("completed");
    expect(await host.shown()).toMatchObject({ status: "signed-out", tools: [] });
    await (await host.turn("Hi")).done();
    expect(host.calls[0]!.tools.filter((tool) => tool.includes("notes"))).toEqual([]);
  });

  it.each(["out", "in again"])("lets no renewal still on its way undo the user signing %s", async (way) => {
    const host = await open([call("list_notes"), say("No."), call("list_notes"), say("Milk.")], { signIn: service.url });
    await signIn(host);
    service.live.access.clear();
    let over: Promise<unknown> | undefined;
    service.auth.renewing = async () => {
      service.auth.renewing = undefined;
      if (way === "in again") return host.act("finishSignIn", answerOf(await start(host)));
      // It may wait for the connection that waits for this, so only for what it does first.
      over = host.act("signOut", { connector: "notes" });
      return host.settled("signed-out");
    };
    await (await host.turn("Read them")).done();
    await over;
    // The turn can end before the late tokens come.
    await vi.waitFor(() => expect(service.given).toHaveLength(way === "out" ? 4 : 6));
    if (way === "out") return expect((await host.shown()).status).toBe("signed-out");
    // The new sign-in's own tokens are held, not the late ones, which the service no longer takes.
    service.live.access.delete(service.given.at(-2)!);
    const before = service.auth.renewals;
    await (await host.turn("Read them")).done();
    expect(service.auth.renewals).toBe(before);
    expect((await host.shown()).status).toBe("connected");
  });

  it("sends the browser back only to this machine or the app's own address, so nobody has another user's code sent to themselves", async () => {
    const host = await open([], { signIn: service.url, address: "https://team.example/" });
    for (const elsewhere of ["http://example.com/", "https://evil.example/cb", "https://team.example.evil.example/", "https://team.example:444/", "http://team.example/"]) expect((await start(host, elsewhere)).status).toBe("failed");
    expect(service.clients.size).toBe(0);
    expect((await start(host, "https://team.example/plugins")).status).toBe("completed");
    const unset = await open([], { signIn: service.url });
    expect((await start(unset, "https://team.example/")).status).toBe("failed");
  });

  it("signs in at another host the service names, reached only at a public address", async () => {
    const at = "https://signin.example";
    service.auth.at = at;
    const real = globalThis.fetch;
    const guarded: boolean[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith(at)) return real(input, init);
      const { dispatcher, ...sent } = init as RequestInit & { dispatcher?: unknown };
      guarded.push(dispatcher !== undefined);
      return real(url.replace(at, new URL(service.url).origin), sent);
    });
    cleanups.push(() => vi.restoreAllMocks());
    const host = await open([call("list_notes"), say("Milk.")], { signIn: service.url });
    await signIn(host);
    service.live.access.clear();
    await (await host.turn("Read them")).done();
    expect([service.auth.renewals, service.calls]).toEqual([1, ["list_notes"]]);
    expect(guarded.length).toBeGreaterThan(0);
    expect(guarded).not.toContain(false);
  });
});
