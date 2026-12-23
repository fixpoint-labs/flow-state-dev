/**
 * Goal check — one principal: who a named reach admits once a run's principal
 * carries `resolvedBy`, set at the door and carried unchanged, with the owner
 * (user, org, tenant) as the only boundary and a webhook delivery's runs held
 * to their own session (FIX-2942). One row per mechanism, each with a control
 * that must fail it; the rows, the assertions and what each control fails are
 * in goal.md.
 *
 * **Model-free.** Real hosts on in-memory stores: an inbound transport host
 * whose door resolves the caller, and a router whose scheduled route fires
 * schedules as its bearer-secret gateway. Sessions a row is about are born
 * from real runs; a row about records from before a field plants them as a
 * store held them. Every reach is judged by the one admission function a
 * block's named reach goes through (`admitNamedSession`), and every refusal is
 * compared with the answer for an id nobody holds.
 *
 * Run: pnpm tsx goals/sessions-reach/one-principal/run.mts
 * Fixture: GOAL_FIXTURE=<file in fixtures/> (default `default.json`)
 * Controls: GOAL_CONTROL=<name> (see goal.md), declared on the goal with their
 *   patches, which the goal DSL applies to the engine's modules as this process
 *   loads them; nothing is written to the checkout.
 *
 * Built on the goal DSL: each row below is an `.it(...)` leg, its failures
 * tagged as goal.md names them (`own-resolver:admit`, `absent:both-absent`, …).
 */
import { z } from "zod";
import { defineFlow, defineResourceCollection, handler, type ScheduleConfig } from "@flow-state-dev/core";
import { latestScheduledTime } from "@flow-state-dev/core/internal";
import {
  createBearerSecretPrincipalResolver,
  createFlowApiRouter,
  createFlowRegistry,
  defaultBodyUserIdPrincipalResolver,
  disposeFlowApiRouter,
  type StoreRegistry
} from "@flow-state-dev/engine";
import {
  createInboundTransportHost,
  createInMemoryStores,
  ensureSessionRecord,
  RequestOwnerMismatchError,
  UnattributedOrgError,
  type Principal
} from "@flow-state-dev/engine/host";
import { admitNamedSession } from "../../../packages/engine/src/context/named-session.ts";
import { claimRequestRecord, resolveCallerRequestId } from "../../../packages/engine/src/context/request-principal.ts";
import { createInitialRequestRecord } from "../../../packages/engine/src/context/initial-request-record.ts";
import { dispatchInternalAs } from "../../../packages/engine/src/durability/dispatch-internal.ts";
import { loadFixture, silentLogger, stripIntentOverrides, type ModulePatch } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";

// Model-free: an ambient model ladder would only make a host refuse to build its resolver.
stripIntentOverrides();

const PRINCIPAL = "packages/engine/src/context/principal.ts";
const REQUEST_PRINCIPAL = "packages/engine/src/context/request-principal.ts";
const NAMED_SESSION = "packages/engine/src/context/named-session.ts";
const RESOLVED_BY = String.raw`return resolvedBy !== undefined && target !== undefined && resolvedBy === target;`;

/** Each control swaps one rule for the wrong one, and must fail the assertion goal.md names. */
const CONTROLS: Record<string, ModulePatch[]> = {
  // Every own-resolver target refused.
  "own-resolver-closed": [{ module: PRINCIPAL, from: RESOLVED_BY, to: "return false;" }],
  // An absent `resolvedBy` on both sides compares equal.
  "resolved-by-loose": [{ module: PRINCIPAL, from: RESOLVED_BY, to: "return resolvedBy === target;" }],
  // A principal no resolver produced matches own-resolver targets too.
  "schedule-person-unscoped": [
    { module: PRINCIPAL, from: RESOLVED_BY, to: "return resolvedBy === undefined || (target !== undefined && resolvedBy === target);" }
  ],
  // The request-id claim lets an owner take over their own pre-org record.
  "claim-owns-pre-org": [
    {
      module: REQUEST_PRINCIPAL,
      from: String.raw`if \(isOwnUnattributed\(record, caller\)\) throw new UnattributedOrgError\("reusing this request id"\);`,
      to: "if (isOwnUnattributed(record, caller)) return;"
    }
  ],
  // The owner comparison skips the user: any session in the caller's org and tenant is theirs.
  "owner-user-loose": [{ module: PRINCIPAL, from: String.raw`if \(record\.userId !== principal\.userId\) return false;`, to: "" }],
  // A gate on reach comes back: a run reaches no session but its own, whoever owns the other.
  "reach-own-session-only": [{ module: NAMED_SESSION, from: String.raw`return admitSession\(context, record\);`, to: "return false;" }],
  // The webhook guard is gone: a run a delivery fired names sessions as any run of its owner does.
  "webhook-unfenced": [
    {
      module: NAMED_SESSION,
      from: String.raw`if \(run\.origin !== undefined && sessionId !== run\.sessionId\) throw new UntrustedReachError\(\);`,
      to: ""
    }
  ]
};

const fixture = z
  .object({
    org: z.string().min(1),
    person: z.string().min(1),
    otherPerson: z.string().min(1),
    scheduledPerson: z.string().min(1),
    gateway: z.string().min(1)
  })
  .parse(loadFixture(import.meta.url, process.env.GOAL_FIXTURE ?? "default.json"));

const ORG = fixture.org;
const PERSON = fixture.person;
const SECRET = "one-principal-scheduler-secret";
const HOURLY = "0 * * * *";
const GATEWAY = { userId: fixture.gateway, orgId: ORG };
const SCHEDULED = { userId: fixture.scheduledPerson, orgId: ORG };
const UNKNOWN = "an-id-nobody-holds";

/** The latest due fire of `HOURLY`: a fixed date would age past the stale bound. */
function latestFire(): string {
  const latest = latestScheduledTime(HOURLY, "UTC", Date.now());
  if (latest === null) throw new Error("setup: the hourly schedule has no due fire");
  return new Date(latest).toISOString();
}

// ── flows ───────────────────────────────────────────────────────────────────

const run = handler({ name: "one-principal-run", inputSchema: z.object({}).passthrough(), outputSchema: z.object({}).passthrough(), execute: () => ({}) });

/** A resolver of its own: the verified-header stand-in two flows share. */
const verifiedHeader = (context: { request?: Request }) => {
  const user = context.request?.headers.get("x-verified-user");
  return user === null || user === undefined ? null : { userId: user, orgId: ORG };
};

const notes = defineFlow({ kind: "notes", actions: { run } })();
const vault = defineFlow({ kind: "vault", actions: { run }, authentication: { resolvePrincipal: verifiedHeader } })();
// The same resolver under another host setting: a principal from its door is another answer.
const vaultLax = defineFlow({ kind: "vault-lax", actions: { run }, authentication: { resolvePrincipal: verifiedHeader, defaultUserId: "anon" } })();

/** The notes a desk session holds, and what the last probe got back when it named another session's. */
const deskNotes = defineResourceCollection({ pattern: "notes/*", scope: "session", stateSchema: z.object({ text: z.string() }) });
let probed: string | undefined;
const seed = handler({
  name: "one-principal-seed",
  inputSchema: z.object({ text: z.string() }),
  outputSchema: z.object({}),
  execute: async ({ text }, ctx) => {
    await (ctx.resources as any).notes.create("n1", { text });
    return {};
  }
});
const probe = handler({
  name: "one-principal-probe",
  inputSchema: z.object({ target: z.string() }),
  outputSchema: z.object({}),
  execute: async ({ target }, ctx) => {
    try {
      const rows = await (ctx.resources as any).at({ session: target }).notes.list();
      probed = JSON.stringify({ ok: rows.map((row: { state: { text: string } }) => row.state.text) });
    } catch (error) {
      probed = JSON.stringify({ name: (error as Error).name, error: (error as Error).message });
    }
    return {};
  }
});
const desk = defineFlow({ kind: "desk", actions: { seed }, internal: { actions: { probe: { block: probe } } }, resources: { notes: deskNotes } })();

const schedule = (extra: Partial<ScheduleConfig>): ScheduleConfig => ({ cron: HOURLY, block: run, session: "per-schedule", onOverlap: "allow", ...extra });
const polls = defineFlow({
  kind: "polls",
  schedules: {
    static: {
      fallback: schedule({}),
      explicit: schedule({ principal: { ...GATEWAY } }),
      named: schedule({ principal: { ...SCHEDULED } }),
      "named-two": schedule({ principal: { ...SCHEDULED } })
    }
  },
  actions: {}
})();

// ── hosts ───────────────────────────────────────────────────────────────────

type Caller = { principal: Principal; sessionId: string };

/** The principal a run started from `requestId`'s record carries: the one its door set. */
async function principalOf(stores: StoreRegistry, requestId: string): Promise<Caller> {
  for (let i = 0; i < 300; i += 1) {
    const record = await stores.request.get(requestId);
    if (record !== undefined && record.status !== "in_progress") {
      if (record.status !== "completed") throw new Error(`setup: request ${requestId} ended ${record.status}`);
      return {
        principal: {
          userId: record.userId,
          orgId: record.orgId!,
          ...(record.tenantId != null ? { tenantId: record.tenantId } : {}),
          ...(record.resolvedBy != null ? { resolvedBy: record.resolvedBy } : {})
        },
        sessionId: record.sessionId!
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`setup: request ${requestId} did not settle`);
}

/** The answer an admission gives, as bytes: a refusal must be the unknown id's. */
const answer = (record: unknown) => JSON.stringify(record ?? null);

/** A host whose own resolver is the body-userId default, with `vault` and `vault-lax` on their own. */
function doorHost() {
  const registry = createFlowRegistry();
  for (const flow of [notes, vault, vaultLax]) registry.register(flow);
  const stores = createInMemoryStores();
  const host = createInboundTransportHost({ registry, stores, resolvePrincipal: defaultBodyUserIdPrincipalResolver, runtimeConfig: { logger: silentLogger } });
  /** Resolve the person at `flowKind`'s door, then run there in `sessionId`: the session is born from that run. */
  const runAt = async (flowKind: string, sessionId: string) => {
    const principal = await host.resolvePrincipal({
      source: "http",
      request: new Request("http://localhost", { headers: { "x-verified-user": PERSON } }),
      envelope: { flowKind, action: "run", input: {}, metadata: { body: { userId: PERSON } } }
    });
    const handle = host.dispatch({ source: "http", flowKind, action: "run", input: {}, sessionId, principal, responseEmitter: null });
    await handle.finished;
    return principalOf(stores, handle.requestId);
  };
  /** `known: false` is a process that can't name the host's resolver. */
  const admit = (caller: Caller, target: string, known = true) =>
    admitNamedSession({ stores, registry, ...(known ? { hostResolver: defaultBodyUserIdPrincipalResolver } : {}), ...caller }, target);
  return { runAt, admit, stores };
}

/** A host that runs the desk's probe block, so a reach goes through `ctx.resources.at` and its fence. */
function deskHost() {
  const registry = createFlowRegistry();
  registry.register(desk);
  const stores = createInMemoryStores();
  // The door names the person in the fixture's organization.
  const resolvePrincipal = () => ({ userId: PERSON, orgId: ORG });
  const host = createInboundTransportHost({
    registry,
    stores,
    resolvePrincipal,
    runtimeConfig: { logger: silentLogger, requestHost: { flows: registry }, hostResolver: resolvePrincipal } as never
  });
  /** Seed `text` into `sessionId` as the person, at the door. */
  const seedAt = async (sessionId: string, text: string) => {
    const principal = await host.resolvePrincipal({
      source: "http",
      request: new Request("http://localhost"),
      envelope: { flowKind: "desk", action: "seed", input: { text }, metadata: {} }
    });
    const handle = host.dispatch({ source: "http", flowKind: "desk", action: "seed", input: { text }, sessionId, principal, responseEmitter: null });
    await handle.finished;
  };
  /** What the probe, run in the person's `from` as an internal dispatch, got back naming `target`; `webhook` stamps the delivery's origin. */
  const probeFrom = async (from: string, target: string, webhook: boolean) => {
    probed = undefined;
    const handle = dispatchInternalAs(host as never, {
      flowKind: "desk",
      entry: "probe",
      input: { target },
      as: { userId: PERSON, orgId: ORG },
      sessionId: from,
      metadata: {},
      ...(webhook ? { origin: "webhook" as const } : {})
    });
    await handle.finished;
    // Set by the probe block as it ran: read through a widened type, past the assignment above.
    const got = probed as string | undefined;
    if (got === undefined) throw new Error(`setup: the probe in ${from} never ran`);
    return got;
  };
  return { seedAt, probeFrom };
}

const routers: ReturnType<typeof createFlowApiRouter>[] = [];

/** A router whose host resolver is the scheduler's bearer secret. */
function scheduleHost() {
  const registry = createFlowRegistry();
  registry.register(polls);
  registry.register(vault);
  const stores = createInMemoryStores();
  const resolvePrincipal = createBearerSecretPrincipalResolver({ secret: SECRET, principal: GATEWAY });
  const router = createFlowApiRouter({ registry, stores, staleSweepIntervalMs: 0, resolvePrincipal, runtimeConfig: { logger: silentLogger } });
  routers.push(router);
  const fire = async (scheduleId: string) => {
    const response = await router.POST(
      new Request(`http://localhost/api/flows/polls/schedules/${scheduleId}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` },
        body: JSON.stringify({ nominalFireTime: latestFire() })
      }),
      { params: { path: ["polls", "schedules", scheduleId, "dispatch"] } }
    );
    const fired = (await response.json()) as { status: string; requestId: string };
    if (fired.status !== "accepted") throw new Error(`setup: schedule ${scheduleId} answered ${JSON.stringify(fired)}`);
    return principalOf(stores, fired.requestId);
  };
  const admit = (caller: Caller, target: string) => admitNamedSession({ stores, registry, hostResolver: resolvePrincipal, ...caller }, target);
  return { fire, admit, stores };
}

/** Plant a session record as a store holds it, born at `at`. */
async function plantSession(stores: StoreRegistry, id: string, at: number, fields: { userId?: string; orgId?: string; flow?: string } = {}) {
  await stores.session.set(
    id,
    {
      id,
      state: {},
      version: 0,
      createdAt: at,
      updatedAt: at,
      flowKind: fields.flow ?? "notes",
      flowId: fields.flow ?? "notes",
      userId: fields.userId ?? PERSON,
      orgId: fields.orgId ?? ORG,
      journal: []
    },
    "any"
  );
}

/** Plant a completed request record in `sessionId`; `orgId: null` is one stored before organizations. */
async function plantRequest(stores: StoreRegistry, id: string, sessionId: string, at: number, fields: { orgId?: string | null } = {}) {
  const record = createInitialRequestRecord(
    {
      requestId: id,
      flowKind: "notes",
      flowId: "notes",
      actionName: "run",
      userId: PERSON,
      sessionId,
      ...(fields.orgId === null ? {} : { orgId: fields.orgId ?? ORG })
    },
    at
  );
  await stores.request.set(id, { ...record, status: "completed", completedAtMs: at, finalizedAtMs: at, updatedAt: at }, "absent");
}

// ── the rows ────────────────────────────────────────────────────────────────

/** A refusal must be the unknown id's answer, byte for byte. */
const refused = (fail: LegContext["fail"], name: string, got: unknown, unknown: unknown) => {
  if (answer(got) !== answer(unknown)) fail(name, `expected the unknown id's answer ${answer(unknown)}, got ${answer(got).slice(0, 200)}`);
};

await goal("sessions-reach › it one principal", { model: "n/a", issue: "FIX-2942" })
  .control("own-resolver-closed", { patches: CONTROLS["own-resolver-closed"]!, mustFail: ["own-resolver:admit"] })
  .control("resolved-by-loose", { patches: CONTROLS["resolved-by-loose"]!, mustFail: ["absent:both-absent"] })
  .control("schedule-person-unscoped", {
    patches: CONTROLS["schedule-person-unscoped"]!,
    mustFail: ["schedule:person-misses-own-resolver"],
    alsoRed: ["absent:no-principal-resolver", "absent:both-absent"]
  })
  .control("owner-user-loose", { patches: CONTROLS["owner-user-loose"]!, mustFail: ["schedule:person-misses-gateway", "hosted:misses-other-owner"] })
  .control("reach-own-session-only", {
    patches: CONTROLS["reach-own-session-only"]!,
    mustFail: ["hosted:reaches-owner", "gateway:shares-owner"],
    alsoRed: ["own-resolver:admit", "schedule:person-reaches", "webhook:owner-without-origin"]
  })
  .control("webhook-unfenced", { patches: CONTROLS["webhook-unfenced"]!, mustFail: ["webhook:fenced"] })
  .control("claim-owns-pre-org", { patches: CONTROLS["claim-owns-pre-org"]!, mustFail: ["pre-org:owner-refused"] })
  .setup(({ defer }) => {
    defer(() => Promise.all(routers.splice(0).map((router) => disposeFlowApiRouter(router))));
    return {};
  })
  .it("own-resolver: a run whose principal the target's own resolver produced reaches that flow's other session", async ({ fail, evidence }) => {
    // own-resolver · a run whose principal the target's own resolver produced reaches that flow's other session.
    const env = doorHost();
    const from = await env.runAt("vault", "v1");
    await env.runAt("vault", "v2");
    if (from.principal.resolvedBy === undefined) fail("own-resolver:admit", "the door set no resolvedBy");
    const reached = await env.admit(from, "v2");
    if (reached?.flowKind !== "vault") fail("own-resolver:admit", `v2 read as ${answer(reached).slice(0, 200)}`);
    evidence(`own-resolver: resolvedBy ${JSON.stringify(from.principal.resolvedBy)} reached v2 (${reached?.flowKind ?? "missing"})`);
  })
  .it("absent: no resolvedBy on the principal, none on the target, or the same resolver under other settings reads as missing", async ({ fail, evidence }) => {
    // absent · no resolvedBy on the principal, none on the target, or the same resolver under other settings: missing.
    const env = doorHost();
    const from = await env.runAt("vault", "v1");
    await env.runAt("vault", "v2");
    const unknown = await env.admit(from, UNKNOWN);
    const { resolvedBy: _resolvedBy, ...noResolver } = from.principal;
    refused(fail, "absent:no-principal-resolver", await env.admit({ ...from, principal: noResolver }, "v2"), unknown);
    refused(fail, "absent:no-target-resolver", await env.admit(from, "v2", false), unknown);
    refused(fail, "absent:both-absent", await env.admit({ ...from, principal: noResolver }, "v2", false), unknown);
    const lax = await env.runAt("vault-lax", "lax1");
    if (lax.principal.resolvedBy === from.principal.resolvedBy) fail("absent:other-settings", "two settings gave one resolvedBy");
    refused(fail, "absent:other-settings", await env.admit(lax, "v2"), unknown);
    evidence(`absent: four refusals compared with ${answer(unknown)}`);
  })
  .it("schedule: a schedule naming a person reaches that person's host-rule targets, and misses own-resolver ones", async ({ fail, evidence }) => {
    // schedule · a schedule naming a person reaches that person's host-rule targets, and misses own-resolver ones.
    const env = scheduleHost();
    const first = await env.fire("named");
    const second = await env.fire("named-two");
    if (first.principal.userId !== SCHEDULED.userId) fail("schedule:person-reaches", `fired as ${first.principal.userId}`);
    const reached = await env.admit(first, second.sessionId);
    if (reached?.userId !== SCHEDULED.userId) fail("schedule:person-reaches", `the other schedule's session read as ${answer(reached).slice(0, 200)}`);
    await plantSession(env.stores, "named-vault", Date.now(), { userId: SCHEDULED.userId, flow: "vault" });
    refused(fail, "schedule:person-misses-own-resolver", await env.admit(first, "named-vault"), await env.admit(first, UNKNOWN));

    // Another owner's session reads as missing: the gateway's, from the person a schedule names.
    const fallback = await env.fire("fallback");
    refused(fail, "schedule:person-misses-gateway", await env.admit(first, fallback.sessionId), await env.admit(first, UNKNOWN));
    evidence(`schedule: ${first.principal.userId} reached ${second.sessionId}, and read the gateway's ${fallback.sessionId} as missing`);
  })
  .it("gateway: schedules that fall back to the gateway, or name it, run as one owner and reach each other's sessions", async ({ fail, evidence }) => {
    // gateway · schedules that fall back to the gateway, or name it, run as one owner and reach each other's sessions.
    const env = scheduleHost();
    const fallback = await env.fire("fallback");
    const explicit = await env.fire("explicit");
    if (fallback.principal.userId !== GATEWAY.userId || explicit.principal.userId !== GATEWAY.userId) {
      fail("gateway:shares-owner", `fired as ${fallback.principal.userId} and ${explicit.principal.userId}`);
    }
    if ((await env.admit(fallback, explicit.sessionId))?.userId !== GATEWAY.userId) fail("gateway:shares-owner", "the fallback read the explicit schedule's session as missing");
    if ((await env.admit(explicit, fallback.sessionId))?.userId !== GATEWAY.userId) fail("gateway:shares-owner", "the explicit schedule read the fallback's session as missing");
    evidence(`gateway: ${fallback.sessionId} and ${explicit.sessionId} reach each other, one owner (${GATEWAY.userId})`);
  })
  .it("hosted: a run in a session the host opened reaches its owner's other sessions and reads another person's as missing", async ({ fail, evidence }) => {
    // hosted · a run in a session the host opened, no person's request among its runs, reaches its owner's other
    // sessions and reads another person's as missing.
    const env = doorHost();
    const own = await env.runAt("notes", "n-own");
    // The organization the door gave the person (this host's resolver authenticates nobody).
    const org = own.principal.orgId!;
    const stores = env.stores;
    const now = Date.now();
    await ensureSessionRecord(
      stores,
      "hosted",
      { flow: notes, sessionId: "hosted", principal: { userId: PERSON, orgId: org }, fromCaller: false, via: "action" },
      () => ({ id: "hosted", flowKind: "notes", flowId: "notes", userId: PERSON, orgId: org, version: 0, createdAt: now, updatedAt: now, journal: [] })
    );
    await plantSession(stores, "other-owner", now, { userId: fixture.otherPerson, orgId: org });
    const hosted: Caller = { principal: { userId: PERSON, orgId: org }, sessionId: "hosted" };
    if ((await env.admit(hosted, own.sessionId))?.userId !== PERSON) fail("hosted:reaches-owner", `${own.sessionId} read as missing from the hosted session`);
    refused(fail, "hosted:misses-other-owner", await env.admit(hosted, "other-owner"), await env.admit(hosted, UNKNOWN));
    evidence(`hosted: the host-opened session reached ${own.sessionId}; ${fixture.otherPerson}'s read as missing`);
  })
  .it("webhook: a delivery's run is refused another of the person's sessions, naming the rule; without the origin it reaches it", async ({ fail, evidence }) => {
    // webhook · a run a delivery fired, in the person's own session, is refused another of their sessions by the
    // webhook guard, naming the rule; the same run without the delivery's origin reaches it.
    const env = deskHost();
    await env.seedAt("w-a", "mine");
    await env.seedAt("w-b", "theirs");
    const fenced = await env.probeFrom("w-a", "w-b", true);
    if (!fenced.includes("UntrustedReachError")) fail("webhook:fenced", `the delivery's run naming w-b got ${fenced.slice(0, 200)}`);
    if (fenced.includes("w-b")) fail("webhook:fenced", "the refusal names the session");
    const own = await env.probeFrom("w-a", "w-a", true);
    if (own !== JSON.stringify({ ok: ["mine"] })) fail("webhook:own-session", `its own session listed ${own.slice(0, 200)}`);
    const unfenced = await env.probeFrom("w-a", "w-b", false);
    if (unfenced !== JSON.stringify({ ok: ["theirs"] })) fail("webhook:owner-without-origin", `the same run with no delivery origin got ${unfenced.slice(0, 200)}`);
    evidence(`webhook: refused with ${fenced}; without the origin the run read ${unfenced}`);
  })
  .it("pre-org: an owner retrying a pre-org request id is refused migration, never given the org; nobody else gets the id", async ({ fail, evidence }) => {
    // pre-org · an owner retrying a request id whose record predates orgs is told it needs
    // migrating, never given its session's org; nobody else gets the id.
    const stores = createInMemoryStores();
    await plantSession(stores, "s-old", Date.now());
    await plantRequest(stores, "req-old", "s-old", Date.now(), { orgId: null });
    const stored = JSON.stringify(await stores.request.get("req-old"));
    const owner = { userId: PERSON, orgId: ORG };
    const other = { userId: fixture.otherPerson, orgId: ORG };
    const ownerId = await resolveCallerRequestId(stores, "req-old", owner);
    if (ownerId !== "req-old") fail("pre-org:owner-refused", `the owner was given ${ownerId}, so the claim never refuses it`);
    if ((await resolveCallerRequestId(stores, "req-old", other)) === "req-old") fail("pre-org:other-refused", "another user was given the id");
    const retry = createInitialRequestRecord(
      { requestId: "req-old", flowKind: "notes", flowId: "notes", actionName: "run", ...owner, sessionId: "s-old" },
      Date.now()
    );
    try {
      const claimed = await claimRequestRecord(stores, notes, retry);
      fail("pre-org:owner-refused", `the owner's claim took the record over (${claimed.orgId ?? "no org"})`);
    } catch (error) {
      if (!(error instanceof UnattributedOrgError)) fail("pre-org:owner-refused", `refused with ${String(error)}`);
    }
    if (JSON.stringify(await stores.request.get("req-old")) !== stored) fail("pre-org:owner-refused", "the stored record changed");
    try {
      await claimRequestRecord(stores, notes, { ...retry, userId: other.userId });
      fail("pre-org:other-refused", "another user's claim was accepted");
    } catch (error) {
      if (!(error instanceof RequestOwnerMismatchError)) fail("pre-org:other-refused", `refused with ${String(error)}`);
    }
    evidence(`pre-org: the owner kept ${ownerId} and was refused migration-required at the claim`);
  })
  .run();
