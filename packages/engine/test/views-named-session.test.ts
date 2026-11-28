/**
 * A view reading another of its caller's sessions by naming it:
 * `ctx.resources.at({ session })` inside a session, user or org view.
 *
 * Why these matter: a screen over a conversation it isn't running in (a
 * worker's board of the chats that filed tasks, a dashboard of one session)
 * reads that session's resources as an action would, through the same owner
 * admission. A view changes nothing, so a write through the handle refuses as
 * any write in a view does; and a session the caller can't reach answers as
 * an id no one holds, with its topic never named, so the view's answer can't
 * tell a watcher which ids exist.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DEFAULT_ORG_ID, defineFlow, defineResource, defineResourceCollection, defineView, handler } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { createFlowRegistry, runAction } from "../src";
import { createInMemoryStores } from "../src/host";
import { runView } from "../src/execution/runView";
import type { SessionRecord, StoreRegistry } from "../src/stores/types";

const notes = defineResourceCollection({ scope: "session", pattern: "notes/*", stateSchema: z.object({ text: z.string() }) });
const prefs = defineResource({ scope: "session", stateSchema: z.object({ theme: z.string().default("light") }) });
const out = z.any().nullable().describe("answer");

type Read = (registry: any) => Promise<unknown>;
let read: Read = async () => null;
/** A view block that runs `read` over the session named `target`, answering what it got or the refusal it met. */
const reader = (name: string) =>
  handler({
    name,
    inputSchema: z.object({ target: z.string() }),
    outputSchema: out,
    execute: async ({ target }, ctx) => {
      try {
        return { ok: await read((ctx.resources as any).at({ session: target })) };
      } catch (error) {
        return { error: (error as Error).message, name: (error as Error).name };
      }
    }
  });
/** A view block that runs `read` and lets what it throws end the view. */
const writer = handler({
  name: "write-through-at",
  inputSchema: z.object({ target: z.string() }),
  outputSchema: out,
  execute: async ({ target }, ctx) => read((ctx.resources as any).at({ session: target }))
});

const flow = defineFlow({
  kind: "desk",
  resources: { notes, prefs },
  actions: {
    note: {
      block: handler({
        name: "note",
        inputSchema: z.object({ text: z.string() }),
        execute: async ({ text }, ctx) => {
          await (ctx.resources as any).notes.upsert("n1", { text });
          await (ctx.resources as any).prefs.patchState({ theme: text });
          return { ok: true };
        }
      })
    }
  },
  views: {
    inSession: defineView({ scope: "session", block: reader("in-session") }),
    inUser: defineView({ scope: "user", block: reader("in-user") }),
    inOrg: defineView({ scope: "org", block: reader("in-org") }),
    write: defineView({ scope: "session", block: writer })
  }
})() as unknown as FlowInstance;

const registry = createFlowRegistry();
registry.register(flow);

async function seed(stores: StoreRegistry, id: string, userId = "alice", orgId = DEFAULT_ORG_ID) {
  const record: SessionRecord = {
    id,
    orgId,
    flowKind: flow.kind,
    flowId: flow.id,
    userId,
    state: {},
    version: 0,
    createdAt: 1,
    updatedAt: 1,
    journal: [],
    lineageId: `lin_${id}`,
    principalKind: "person"
  };
  await stores.session.set(id, record, "any");
  const result = await runAction({ flow, actionName: "note" as never, input: { text: `in ${id}` } as never, userId, orgId, sessionId: id, stores, runtimeConfig: {} });
  expect(result.error).toBeUndefined();
}

async function boot() {
  const stores = createInMemoryStores();
  await seed(stores, "a");
  await seed(stores, "b");
  await seed(stores, "bobs", "bob");
  await seed(stores, "elsewhere", "alice", "globex");
  /** Run view `viewName` as alice, a person, on session `a` for a session view. */
  const view = (viewName: string, target: string) =>
    runView({
      flow,
      viewName,
      input: { target },
      userId: "alice",
      orgId: DEFAULT_ORG_ID,
      stores,
      principalKind: "person",
      flows: registry,
      ...(viewName === "inSession" || viewName === "write" ? { sessionId: "a" } : {})
    });
  return { stores, view };
}

const readBoth: Read = async (b) => ({
  notes: (await b.notes.list()).map((entry: { state: { text: string } }) => entry.state.text),
  theme: (await b.prefs.readState()).theme
});

describe("ctx.resources.at in a view", () => {
  for (const viewName of ["inSession", "inUser", "inOrg"] as const) {
    it(`reads another of the caller's sessions in a ${viewName.slice(2).toLowerCase()} view, heard on that session's topic`, async () => {
      const env = await boot();
      read = readBoth;
      const answer = await env.view(viewName, "b");
      expect(answer.output).toEqual({ ok: { notes: ["in b"], theme: "in b" } });
      expect(answer.topics).toContainEqual({ scope: "session", id: "b" });
      expect(answer.hears.find((hearing) => hearing.topic.scope === "session" && hearing.topic.id === "b")).toEqual({
        topic: { scope: "session", id: "b" },
        kinds: ["resource"],
        paths: ["notes", "prefs"]
      });
    });
  }

  it("answers another user's session, and the caller's own in another org, as one no one holds, never naming its topic", async () => {
    const env = await boot();
    read = readBoth;
    for (const viewName of ["inSession", "inUser"] as const) {
      for (const target of ["bobs", "elsewhere", "nobody"]) {
        const answer = await env.view(viewName, target);
        expect(answer.output, `${viewName} → ${target}`).toEqual({ error: "Session not found", name: "SessionNotFoundError" });
        expect(answer.topics).not.toContainEqual({ scope: "session", id: target });
      }
    }
  });

  it("refuses a write through it with read_only, as every write in a view, and leaves the session unchanged", async () => {
    const env = await boot();
    const writes: Read[] = [
      async (b) => b.notes.create("n2", { text: "from a view" }),
      async (b) => b.notes.upsert("n1", { text: "from a view" }),
      async (b) => b.notes.delete("n1"),
      async (b) => (await b.notes.get("n1")).patchState({ text: "from a view" }),
      async (b) => b.prefs.patchState({ theme: "from a view" }),
      async (b) => b.prefs.writeContent("from a view")
    ];
    for (const write of writes) {
      read = write;
      await expect(env.view("write", "b")).rejects.toMatchObject({ code: "read_only" });
    }
    read = readBoth;
    expect((await env.view("inSession", "b")).output).toEqual({ ok: { notes: ["in b"], theme: "in b" } });
  });
});
