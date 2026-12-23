/**
 * Goal check — name a session: a block in one session reads, lists and writes
 * another of its owner's sessions' resources by naming it,
 * `ctx.resources.at({ session }).<name>`, its collections and its single
 * resources alike (FIX-2942), and a view reads one the same way and hears a
 * change there. The rows, the assertions
 * and what each control fails are in goal.md.
 *
 * **Model-free.** A real `createFlowState` host on in-memory stores, its door
 * resolving the caller from two headers, its router's sweeper firing wakes.
 * Every session a row reaches is born from a real run at a door; the cases a
 * door can't make (another tenant's session, one with no org) are planted as
 * a store holds them. Every answer is what the block got back, and what the
 * named session heard is read off the bus and from the turns its entry ran,
 * never from the admission function.
 *
 * Run: pnpm tsx goals/sessions-reach/name-a-session/run.mts
 * Fixture: GOAL_FIXTURE=<file in fixtures/> (default `default.json`)
 * Controls: GOAL_CONTROL=<name> (see goal.md), declared on the goal with their
 *   patches, which the goal DSL applies to the engine's modules as this process
 *   loads them; nothing is written to the checkout.
 *
 * Built on the goal DSL: setup boots the host and seeds the sessions; each row
 * below is an `.it(...)` leg, its failures tagged as goal.md names them
 * (`same-owner:read`, `refusal:other-org`, …).
 */
import { z } from "zod";
import { defineFlow, defineResource, defineResourceCollection, defineView, handler } from "@flow-state-dev/core";
import { requireRequestHost } from "@flow-state-dev/core/internal";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import type { InboundTransportHost } from "@flow-state-dev/engine/host";
import { dispatchInternalAs } from "../../../packages/engine/src/durability/dispatch-internal.ts";
import { hearsNotice, type ViewHearing } from "../../../packages/contracts/src/types/view-hearing.ts";
import { loadFixture, silentLogger, sleep, stripIntentOverrides, type ModulePatch } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

// Model-free: an ambient model ladder would only make a host refuse to build its resolver.
stripIntentOverrides();

const PRINCIPAL = "packages/engine/src/context/principal.ts";
const WAKES = "packages/engine/src/stores/memory/wake-store.ts";
const NAMED_SESSION_RESOURCES = "packages/engine/src/context/named-session-resources.ts";

/** Each control swaps one rule for the wrong one, and must fail the assertion goal.md names. */
const CONTROLS: Record<string, ModulePatch[]> = {
  // The owner comparison checks the user only: another org's session is the user's.
  "owner-user-only": [
    { module: PRINCIPAL, from: String.raw`if \(\(record\.orgId \?\? undefined\) !== principal\.orgId\) return false;`, to: "" },
    { module: PRINCIPAL, from: String.raw`return tenantMatches\(record\.tenantId \?\? undefined, principal\.tenantId\);`, to: "return true;" }
  ],
  // Wakes stop coalescing: each write's is kept apart (by its due time), so each starts a turn.
  "turn-per-write": [
    {
      module: WAKES,
      from: String.raw`const base = \x60\$\{key\.tenantId \?\? ""\}\\u0000\$\{key\.sessionId\}\\u0000\$\{key\.entry\}\x60;`,
      to: 'const base = `${key.tenantId ?? ""}\\u0000${key.sessionId}\\u0000${key.entry}\\u0000${key.dueAt ?? ""}`;'
    }
  ],
  // A view's read through `at` is not recorded: the view never hears a change in the session it named.
  "view-at-unrecorded": [
    {
      module: NAMED_SESSION_RESOURCES,
      from: String.raw`recordNamedRead\?\.\(named, accessor, storageReachOf\(`,
      to: "void (named, accessor, storageReachOf("
    }
  ],
  // The fence reads the webhook source only, not the origin a delivery's owner runs carry.
  "webhook-source-only": [
    {
      module: NAMED_SESSION_RESOURCES,
      from: String.raw`fence: \{ origin: readDeliveryOrigin\(options\.source, options\.metadata\), sessionId \}`,
      to: 'fence: { origin: options.source === "webhook" ? "webhook" : undefined, sessionId }'
    }
  ]
};

const fixture = z
  .object({ org: z.string().min(1), otherOrg: z.string().min(1), person: z.string().min(1), otherPerson: z.string().min(1), tenant: z.string().min(1) })
  .parse(loadFixture(import.meta.url, process.env.GOAL_FIXTURE ?? "default.json"));

const ORG = fixture.org;
const PERSON = fixture.person;
const UNKNOWN = "an-id-nobody-holds";
const BURST = 20;

// ── flows ───────────────────────────────────────────────────────────────────

const row = z.object({ text: z.string() });
/** The one definition both flows declare: each session has its own entries. */
const notes = defineResourceCollection({ pattern: "notes/*", scope: "session", stateSchema: row, client: {} });
/** An inbox whose writes from another session start a turn of `inboxChanged` there. */
const inbox = defineResourceCollection({ pattern: "inbox/*", scope: "session", stateSchema: row, wakeEntry: "inboxChanged" });
/** A single resource every flow declares: each session has its own state and content. */
const prefs = defineResource({ scope: "session", stateSchema: z.object({ theme: z.string().default("light") }), client: {} });

type Verb = "read" | "list" | "write" | "burst" | "read-single" | "write-single";
/** What each `probe` run got back, in order: the block's own answer, as bytes. */
const answers: string[] = [];
/** Each turn of `inboxChanged`: the session it ran in and how many rows it read. */
const turns: Array<{ session: string; rows: number }> = [];

const probe = handler({
  name: "name-a-session-probe",
  inputSchema: z.object({ target: z.string(), verb: z.enum(["read", "list", "write", "burst", "read-single", "write-single"]), text: z.string().optional() }),
  outputSchema: z.object({}),
  execute: async ({ target, verb, text }, ctx) => {
    const named = (ctx.resources as any).at({ session: target });
    const act: Record<Verb, () => Promise<unknown>> = {
      read: async () => (await named.notes.getOptional("n1"))?.state.text ?? null,
      list: async () => (await named.notes.list()).map((r: { state: { text: string } }) => r.state.text).sort(),
      write: async () => (await named.notes.create(`from-${ctx.request.identity.id}`, { text: text ?? "written" })).state.text,
      burst: async () => {
        for (let i = 0; i < BURST; i += 1) await named.inbox.create(`m${i}`, { text: `ending ${i}` });
        return BURST;
      },
      "read-single": async () => ({ theme: (await named.prefs.readState()).theme, content: await named.prefs.readContent() }),
      "write-single": async () => {
        await named.prefs.patchState({ theme: text ?? "dark" });
        await named.prefs.writeContent(`set by ${ctx.session.identity.id}`);
        return (await named.prefs.readState()).theme;
      }
    };
    try {
      answers.push(JSON.stringify({ ok: await act[verb]() }));
    } catch (error) {
      answers.push(JSON.stringify({ error: (error as Error).name, message: (error as Error).message }));
    }
    return {};
  }
});

const seed = handler({
  name: "name-a-session-seed",
  inputSchema: z.object({ text: z.string() }),
  outputSchema: z.object({}),
  execute: async ({ text }, ctx) => {
    await (ctx.resources as any).notes.create("n1", { text });
    await (ctx.resources as any).prefs.patchState({ theme: text });
    return {};
  }
});

/** The turn a write from another session starts: reads what changed, then settles its wake. */
const inboxChanged = handler({
  name: "name-a-session-inbox-changed",
  inputSchema: z.object({}).passthrough(),
  outputSchema: z.object({}),
  execute: async (_input, ctx) => {
    const wakes = requireRequestHost(ctx).wakes;
    const read = await wakes?.read("inboxChanged");
    turns.push({ session: ctx.session.identity.id, rows: (await (ctx.resources as any).inbox.list()).length });
    if (wakes !== undefined && read !== undefined) await wakes.settle("inboxChanged", read, null);
    return {};
  }
});

/** A user view, with no session of its own, reading the session it names; its answer or refusal, as bytes. */
const peek = handler({
  name: "name-a-session-peek",
  inputSchema: z.object({ target: z.string() }),
  outputSchema: z.object({ answer: z.string() }),
  execute: async ({ target }, ctx) => {
    const named = (ctx.resources as any).at({ session: target });
    try {
      const notes = (await named.notes.list()).map((r: { state: { text: string } }) => r.state.text).sort();
      return { answer: JSON.stringify({ ok: { notes, theme: (await named.prefs.readState()).theme } }) };
    } catch (error) {
      return { answer: JSON.stringify({ error: (error as Error).name, message: (error as Error).message }) };
    }
  }
});
/** A user view that tries to write the session it names. */
const scribble = handler({
  name: "name-a-session-scribble",
  inputSchema: z.object({ target: z.string() }),
  outputSchema: z.object({}),
  execute: async ({ target }, ctx) => {
    await (ctx.resources as any).at({ session: target }).notes.create("from-a-view", { text: "from a view" });
    return {};
  }
});

const actions = { probe, seed };
const internal = { actions: { probe: { block: probe }, inboxChanged: { block: inboxChanged } } };
const alpha = defineFlow({
  kind: "alpha",
  actions,
  internal,
  resources: { notes, inbox, prefs },
  views: { peek: defineView({ scope: "user", block: peek }), scribble: defineView({ scope: "user", block: scribble }) }
})();
const beta = defineFlow({ kind: "beta", actions, internal, resources: { notes, inbox, prefs } })();
/** A flow with a resolver of its own: a principal from the host's door is not one it produced. */
const vault = defineFlow({
  kind: "vault",
  actions,
  resources: { notes, inbox, prefs },
  authentication: {
    resolvePrincipal: (context: { request?: Request }) => {
      const user = context.request?.headers.get("x-verified-user");
      return user === null || user === undefined ? null : { userId: user, orgId: ORG };
    }
  }
})();

// ── the host ────────────────────────────────────────────────────────────────

async function boot() {
  let host: InboundTransportHost | undefined;
  const state = createFlowState({
    flows: [alpha, beta, vault],
    stores: { default: { primary: inMemoryStores() } },
    // Wakes need durable execution; in-memory stores leave it off by default.
    durable: true,
    logger: silentLogger,
    resolvePrincipal: (context: { request?: Request }) => {
      const user = context.request?.headers.get("x-user");
      const org = context.request?.headers.get("x-org");
      return typeof user === "string" ? { userId: user, orgId: org ?? ORG } : null;
    },
    adapters: [{ source: "goal", createBindings: (h: InboundTransportHost) => ((host = h), {}) }]
  } as never);
  await state.getRouter();
  if (host === undefined) throw new Error("setup: the host was never handed to the adapter");
  const door = host;
  // The stores the host runs on, its in-memory bus included.
  const stores = door.stores;

  /** Run `action` in `sessionId` as `userId` of `orgId`, through the door at `flowKind`. */
  const runAt = async (flowKind: string, sessionId: string, action: string, input: Record<string, unknown>, who = { userId: PERSON, orgId: ORG }) => {
    const principal = await door.resolvePrincipal({
      source: "http",
      request: new Request("http://localhost", { headers: { "x-user": who.userId, "x-org": who.orgId, "x-verified-user": who.userId } }),
      envelope: { flowKind, action, input, metadata: {} }
    });
    const handle = door.dispatch({ source: "http", flowKind, action, input, sessionId, principal, responseEmitter: null });
    await handle.finished;
    const record = await stores.request.get(handle.requestId);
    if (record?.status !== "completed") throw new Error(`setup: ${flowKind}/${action} in ${sessionId} ended ${record?.status}`);
  };
  /** What a block in alice's session `a` got back for `verb` on `target`. */
  const reach = async (target: string, verb: Verb, from = "a", flowKind = "alpha") => {
    const before = answers.length;
    await runAt(flowKind, from, "probe", { target, verb });
    if (answers.length !== before + 1) throw new Error(`setup: the probe ran ${answers.length - before} times`);
    return answers.at(-1)!;
  };
  /** The same, from a run a webhook delivery fired: an owner run carrying the delivery's origin. */
  const reachFromDelivery = async (target: string, verb: Verb) => {
    const before = answers.length;
    const handle = dispatchInternalAs(door as never, {
      flowKind: "alpha",
      entry: "probe",
      input: { target, verb },
      as: { userId: PERSON, orgId: ORG },
      sessionId: "a",
      metadata: {},
      origin: "webhook"
    });
    await handle.finished;
    if (answers.length !== before + 1) throw new Error(`setup: the delivery's probe ran ${answers.length - before} times`);
    return answers.at(-1)!;
  };
  /**
   * The same, from a run in a session no person's request opened: an internal
   * dispatch as alice, which gives birth to its own session (as a host opens a
   * worker's session, or a schedule's fire opens its own).
   */
  const reachFromHosted = async (target: string, verb: Verb) => {
    const before = answers.length;
    const handle = dispatchInternalAs(door as never, {
      flowKind: "alpha",
      entry: "probe",
      input: { target, verb },
      as: { userId: PERSON, orgId: ORG },
      sessionId: "hosted-own",
      metadata: {}
    });
    await handle.finished;
    if (answers.length !== before + 1) throw new Error(`setup: the hosted probe ran ${answers.length - before} times`);
    return answers.at(-1)!;
  };
  /** Every resource notice on `sessionId`'s topic, from now on. */
  const hear = (sessionId: string, tenantId = "") => {
    const heard: unknown[] = [];
    stores.bus!.subscribe({ scope: "session", id: sessionId, tenantId }, (notice) => {
      if (notice.kind === "resource") heard.push(notice);
    });
    return heard;
  };
  /**
   * Plant a session record as a store holds it: the cases no door can make.
   * Another tenant's is planted at the key the caller's lookup reads, the
   * key-ambiguity case, so only its stored tenant tells it apart.
   */
  const plant = async (id: string, fields: { tenantId?: string; orgId?: string | null }) => {
    const key = id;
    const now = Date.now();
    await stores.session.set(
      key,
      {
        id: key,
        state: {},
        version: 0,
        createdAt: now,
        updatedAt: now,
        flowKind: "beta",
        flowId: "beta",
        userId: PERSON,
        journal: [],
        ...(fields.orgId === null ? {} : { orgId: fields.orgId ?? ORG }),
        ...(fields.tenantId !== undefined ? { tenantId: fields.tenantId } : {})
      },
      "absent"
    );
    await stores.resourceState.set("session", key, "notes/n1", { text: `planted ${id}` } as never, "any");
    await stores.resourceState.set("session", key, "prefs", { theme: `planted ${id}` } as never, "any");
  };
  /** The stored rows of `sessionId`'s notes. */
  const storedNotes = async (sessionId: string) =>
    Object.values(await stores.resourceState.getByPrefix("session", sessionId, "notes/")).map((r) => (r.state as { text: string }).text).sort();
  /** The stored state and content of `sessionId`'s prefs. */
  const storedPrefs = async (sessionId: string) => ({
    theme: ((await stores.resourceState.get("session", sessionId, "prefs"))?.state as { theme?: string } | undefined)?.theme ?? null,
    content: (await stores.content.get("session", sessionId, "prefs")) ?? null
  });
  /** Run alpha's user view `viewName` on `target` as alice, through the view route at the door: its status and body. */
  const router = (await state.getRouter()) as never as { POST: (request: Request, context: { params: { path: string[] } }) => Promise<Response> };
  const view = async (viewName: string, target: string) => {
    const path = ["alpha", "views", viewName];
    const response = await router.POST(
      new Request(`http://localhost/api/flows/${path.join("/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-user": PERSON, "x-org": ORG },
        body: JSON.stringify({ input: { target } })
      }),
      { params: { path } }
    );
    return { status: response.status, body: await response.text() };
  };
  /** Every notice on `sessionId`'s topic from now on, as the socket would send it on that wire topic. */
  const hearAll = (sessionId: string) => {
    const heard: Array<{ topic: { scope: "session"; id: string; resource?: string }; kind: string }> = [];
    stores.bus!.subscribe({ scope: "session", id: sessionId, tenantId: "" }, (notice) => {
      const resource = notice.topic.resource !== undefined ? { resource: notice.topic.resource } : {};
      heard.push({ topic: { scope: "session", id: sessionId, ...resource }, kind: notice.kind });
    });
    return heard;
  };
  return { runAt, reach, reachFromDelivery, reachFromHosted, hear, hearAll, view, plant, storedNotes, storedPrefs, dispose: () => state.dispose() };
}

// ── the rows ────────────────────────────────────────────────────────────────

const ok = (value: unknown) => JSON.stringify({ ok: value });

await goal("sessions-reach › name a session", { model: "n/a", issue: "FIX-2942" })
  .control("owner-user-only", {
    patches: CONTROLS["owner-user-only"]!,
    mustFail: ["refusal:other-org", "single:other-org"],
    alsoRed: ["view:refusal", "refusal", "single"]
  })
  .control("turn-per-write", { patches: CONTROLS["turn-per-write"]!, mustFail: ["same-owner:one-turn-per-burst"] })
  .control("webhook-source-only", {
    patches: CONTROLS["webhook-source-only"]!,
    mustFail: ["webhook:the-owner-run-is-refused"],
    alsoRed: ["webhook:names-the-rule", "view:read"]
  })
  .control("view-at-unrecorded", { patches: CONTROLS["view-at-unrecorded"]!, mustFail: ["view:told"] })
  .setup(async ({ defer }) => {
    const env = await boot();
    defer(() => env.dispose());
    // Sessions born from real runs: alice's `a` (alpha) and `b` (beta), bob's, alice's in another org, alice's at vault.
    await env.runAt("alpha", "a", "seed", { text: "mine" });
    await env.runAt("beta", "b", "seed", { text: "theirs" });
    await env.runAt("beta", "bob-s", "seed", { text: "bob's" }, { userId: fixture.otherPerson, orgId: ORG });
    await env.runAt("beta", "other-org", "seed", { text: "elsewhere" }, { userId: PERSON, orgId: fixture.otherOrg });
    await env.runAt("vault", "vault-s", "seed", { text: "vaulted" });
    await env.plant("other-tenant", { tenantId: fixture.tenant });
    await env.plant("no-org", { orgId: null });
    return { env };
  })
  .it("same-owner: B's notes are read, listed and written by alpha's definition, with one notice on B's topic per write", async ({ env, fail, over, evidence }) => {
    // same-owner · B's notes read, listed and written, by alpha's definition at beta's session.
    const read = await env.reach("b", "read");
    if (read !== ok("theirs")) fail("same-owner:read", `read ${read}`);
    const listed = await env.reach("b", "list");
    if (listed !== ok(["theirs"])) fail("same-owner:list", `listed ${listed}`);
    const onB = env.hear("b");
    const onA = env.hear("a");
    const wrote = await env.reach("b", "write");
    if (wrote !== ok("written")) fail("same-owner:write", `wrote ${wrote}`);
    // B's own run reads the write as its own data.
    const own = await env.reach("b", "list", "b", "beta");
    if (own !== ok(["theirs", "written"])) fail("same-owner:write", `B's own run lists ${own}`);
    if (onB.length !== 1) fail("same-owner:one-notice-per-write", `B's topic heard ${onB.length} notices for one write`);
    if (onA.length !== 0) fail("same-owner:one-notice-per-write", `A's topic heard ${onA.length} of B's write`);
    evidence(`same-owner: read ${read}, listed ${listed}, wrote ${wrote}; B heard ${onB.length}, A heard ${onA.length}`);
  })
  .it("same-owner: a burst of writes starts one turn of B's entry, as a wake", async ({ env, fail, over, evidence }) => {
    // same-owner · twenty writes in one burst start one turn of B's entry, as a wake.
    await env.reach("b", "burst");
    const deadline = Date.now() + 15_000;
    while (turns.length === 0 && Date.now() < deadline) await sleep(100);
    // Long enough for a second turn, were each write its own: past the wake's due time and a sweeper tick.
    await sleep(4_000);
    const inB = turns.filter((t) => t.session === "b");
    if (inB.length !== 1) fail("same-owner:one-turn-per-burst", `${BURST} writes started ${inB.length} turns of B's entry`);
    else if (inB[0]!.rows !== BURST) fail("same-owner:one-turn-per-burst", `the turn read ${inB[0]!.rows} of ${BURST} rows`);
    if (turns.some((t) => t.session !== "b")) fail("same-owner:one-turn-per-burst", `a turn ran in ${JSON.stringify(turns)}`);
    evidence(`burst: ${BURST} writes, ${inB.length} turn(s) of inboxChanged in b, reading ${inB[0]?.rows ?? 0} rows`);
  })
  .it("single: B's single resource is read and written through the async handle, and B's own run reads the write", async ({ env, fail, over, evidence }) => {
    // single · B's single resource read and written through the async handle, by alpha's definition; B's own run reads the write.
    const read = await env.reach("b", "read-single");
    if (read !== ok({ theme: "theirs", content: null })) fail("single:read", `read ${read}`);
    const onB = env.hear("b");
    const onA = env.hear("a");
    const wrote = await env.reach("b", "write-single", "a");
    if (wrote !== ok("dark")) fail("single:write", `wrote ${wrote}`);
    const own = await env.reach("b", "read-single", "b", "beta");
    if (own !== ok({ theme: "dark", content: "set by a" })) fail("single:write", `B's own run reads ${own}`);
    const mine = await env.storedPrefs("a");
    if (mine.theme !== "mine" || mine.content !== null) fail("single:write", `A's own prefs became ${JSON.stringify(mine)}`);
    // One notice for the state write and one for the content write, each on B's topic.
    if (onB.length !== 2) fail("single:one-notice-per-write", `B's topic heard ${onB.length} notices for two writes`);
    if (onA.length !== 0) fail("single:one-notice-per-write", `A's topic heard ${onA.length} of B's writes`);
    evidence(`single: read ${read}, wrote ${wrote}, B's own run read ${own}; B heard ${onB.length}, A heard ${onA.length}`);
  })
  .it("same-owner:hosted: a run in a session no person's request opened reads its owner's other session as her run does", async ({ env, fail, over, evidence }) => {
    // same-owner:hosted · a run in a session no person's request opened reads its owner's
    // other session as her run in `a` does, and reads another person's as missing.
    const verbs = over("same-owner:hosted · verbs", ["read", "list", "read-single"] as const);
    for (const verb of verbs) {
      const fromHosted = await env.reachFromHosted("b", verb);
      const fromA = await env.reach("b", verb);
      if (fromHosted !== fromA) fail("same-owner:hosted", `${verb} of b answered ${fromHosted.slice(0, 160)}, alice's run in a ${fromA.slice(0, 160)}`);
      const other = await env.reachFromHosted("bob-s", verb);
      const missing = await env.reachFromHosted(UNKNOWN, verb);
      if (other !== missing) fail("same-owner:hosted", `${verb} of bob's session answered ${other.slice(0, 160)}, an unknown id ${missing}`);
    }
    evidence(`same-owner:hosted: ${verbs.length} verbs from hosted-own read b as alice's run in a does; bob's read as missing`);
  })
  .it("refusal: each case answers read, list and write exactly as an id nobody holds, and nothing lands", async ({ env, fail, over, evidence }) => {
    // refusal · each case answers read, list and write exactly as an id nobody holds, and nothing lands.
    const verbs = over("refusal · verbs", ["read", "list", "write"] as const);
    const unknown: Record<string, string> = {};
    for (const verb of verbs) unknown[verb] = await env.reach(UNKNOWN, verb);
    if (!unknown.read!.includes("SessionNotFoundError")) fail("refusal", `an unknown id read as ${unknown.read}`);
    const cases: Array<[string, string]> = [
      ["other-user", "bob-s"],
      ["other-org", "other-org"],
      ["other-tenant", "other-tenant"],
      ["no-org", "no-org"],
      ["own-resolver", "vault-s"]
    ];
    for (const [name, target] of over("refusal · cases", cases)) {
      for (const verb of verbs) {
        const got = await env.reach(target, verb);
        if (got !== unknown[verb]) fail(`refusal:${name}`, `${verb} answered ${got.slice(0, 160)}, an unknown id ${unknown[verb]}`);
      }
    }
    for (const [target, seeded] of [["bob-s", "bob's"], ["other-org", "elsewhere"], ["vault-s", "vaulted"], ["b", null]] as const) {
      const rows = await env.storedNotes(target);
      if (seeded !== null && JSON.stringify(rows) !== JSON.stringify([seeded])) fail("refusal", `${target} holds ${JSON.stringify(rows)} after the refused writes`);
    }
    evidence(`refusal: ${cases.length} cases, ${verbs.length} verbs each, answered ${unknown.read}`);
  })
  .it("single: each refusal case answers a single resource's read and write as an id nobody holds, and nothing lands", async ({ env, fail, over, evidence }) => {
    // single · each refusal case answers a single resource's read and write exactly as an id nobody holds, and nothing lands.
    const verbs = over("single · verbs", ["read-single", "write-single"] as const);
    const unknown: Record<string, string> = {};
    for (const verb of verbs) unknown[verb] = await env.reach(UNKNOWN, verb);
    if (!unknown["read-single"]!.includes("SessionNotFoundError")) fail("single", `an unknown id read as ${unknown["read-single"]}`);
    const cases: Array<[string, string, string]> = [
      ["other-user", "bob-s", "bob's"],
      ["other-org", "other-org", "elsewhere"],
      ["other-tenant", "other-tenant", "planted other-tenant"],
      ["no-org", "no-org", "planted no-org"],
      ["own-resolver", "vault-s", "vaulted"]
    ];
    for (const [name, target] of over("single · cases", cases)) {
      for (const verb of verbs) {
        const got = await env.reach(target, verb);
        if (got !== unknown[verb]) fail(`single:${name}`, `${verb} answered ${got.slice(0, 160)}, an unknown id ${unknown[verb]}`);
      }
    }
    for (const [, target, seeded] of cases) {
      const stored = await env.storedPrefs(target);
      if (stored.theme !== seeded || stored.content !== null) fail("single", `${target}'s prefs hold ${JSON.stringify(stored)} after the refused writes`);
    }
    evidence(`single refusal: ${cases.length} cases, ${verbs.length} verbs each, answered ${unknown["read-single"]}`);
  })
  .it("webhook: an owner run a delivery fired is refused alike on every verb, naming the rule", async ({ env, fail, over, evidence }) => {
    // webhook · an owner run a delivery fired is refused alike on every verb, naming the rule; its own session is its own.
    const verbs = over("webhook · verbs", ["read", "list", "write", "read-single", "write-single"] as const);
    const said = new Set<string>();
    for (const verb of verbs) {
      const got = await env.reachFromDelivery("b", verb);
      said.add(got);
      if (!got.includes("UntrustedReachError")) fail("webhook:the-owner-run-is-refused", `${verb} on b answered ${got.slice(0, 160)}`);
    }
    const unknownToo = await env.reachFromDelivery(UNKNOWN, "read");
    said.add(unknownToo);
    if (said.size !== 1) fail("webhook:names-the-rule", `${said.size} different refusals: ${[...said].join(" | ").slice(0, 300)}`);
    if ([...said][0]?.includes("\"b\"")) fail("webhook:names-the-rule", "the refusal names the session");
    const own = await env.reachFromDelivery("a", "list");
    if (own !== ok(["mine"])) fail("webhook:own-session", `its own session listed ${own}`);
    const rowsInB = await env.storedNotes("b");
    if (rowsInB.length !== 2) fail("webhook:the-owner-run-is-refused", `b holds ${JSON.stringify(rowsInB)} after the refused write`);
    const prefsInB = await env.storedPrefs("b");
    if (prefsInB.theme !== "dark" || prefsInB.content !== "set by a") fail("webhook:the-owner-run-is-refused", `b's prefs hold ${JSON.stringify(prefsInB)} after the refused write`);
    evidence(`webhook: refused with ${[...said][0]}`);
  })
  .it("view: a user view reads b through `at`, hears a write there, answers a refused session as missing, and writes nothing", async ({ env, fail, over, evidence }) => {
    // view · a user view reads b through `at`, hears a write there, answers a refused session as missing, and writes nothing.
    type Answer = { output: { answer: string }; topics: Array<{ scope: string; id?: string }>; hears: ViewHearing[] };
    const peek = async (target: string): Promise<Answer> => {
      const got = await env.view("peek", target);
      if (got.status !== 200) throw new Error(`setup: the view on ${target} answered ${got.status} ${got.body.slice(0, 200)}`);
      return JSON.parse(got.body) as Answer;
    };
    const before = await peek("b");
    const expected = ok({ notes: ["theirs", "written"], theme: "dark" });
    if (before.output.answer !== expected) fail("view:read", `the view read ${before.output.answer}`);
    // The write lands in b from b's own run; the view hears it on b's topic, by its own hearing.
    const onB = env.hearAll("b");
    await env.reach("b", "write", "b", "beta");
    await sleep(50);
    const told = onB.filter((notice) => hearsNotice(before.hears, notice as never));
    if (told.length === 0) fail("view:told", `b's topic carried ${onB.length} notices, none the view hears (it hears ${JSON.stringify(before.hears)})`);
    const after = await peek("b");
    if (after.output.answer === before.output.answer) fail("view:told", `the view read the same after the write: ${after.output.answer}`);
    // A session the caller can't reach answers as an id nobody holds, and its topic is never named.
    const unknown = (await peek(UNKNOWN)).output.answer;
    if (!unknown.includes("SessionNotFoundError")) fail("view:refusal", `an unknown id read as ${unknown}`);
    for (const target of ["bob-s", "other-org", "vault-s"]) {
      const refused = await peek(target);
      if (refused.output.answer !== unknown) fail("view:refusal", `${target} answered ${refused.output.answer.slice(0, 160)}, an unknown id ${unknown}`);
      if (refused.topics.some((topic) => topic.scope === "session" && topic.id === target)) fail("view:refusal", `the answer names ${target}'s topic`);
    }
    // A write through `at` in a view refuses as every write in a view does, and nothing lands.
    const rowsBefore = await env.storedNotes("b");
    const wrote = await env.view("scribble", "b");
    if (wrote.status !== 409 || !wrote.body.includes("read_only")) fail("view:write-refused", `the write answered ${wrote.status} ${wrote.body.slice(0, 160)}`);
    const rowsAfter = await env.storedNotes("b");
    if (JSON.stringify(rowsAfter) !== JSON.stringify(rowsBefore)) fail("view:write-refused", `b holds ${JSON.stringify(rowsAfter)} after the view's write`);
    evidence(`view: read ${before.output.answer}; told by ${told.length} of ${onB.length} notices on b; then read ${after.output.answer}; write answered ${wrote.status}`);
  })
  .run();
