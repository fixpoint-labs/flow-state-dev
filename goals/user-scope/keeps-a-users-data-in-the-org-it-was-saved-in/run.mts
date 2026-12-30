/** What this run proves is `goal.md` beside this file. */
import { join } from "node:path";
import { createFlowApiRouter, createFlowRegistry, type StoreRegistry, createInProcessFetch } from "@flow-state-dev/engine";
import { createSQLiteStores } from "@flow-state-dev/store-sqlite/host";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { loadFixture, silentLogger, stripIntentOverrides } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";
import { FLOW_ID, notesApp, verified } from "./fixtures/notes-app";

type Fixture = {
  alice: string;
  bob: string;
  acme: string;
  globex: string;
  markers: { state: string; shared: string; isolated: string };
};
type Who = { user: string; org: string };
type Router = ReturnType<typeof createFlowApiRouter>;

stripIntentOverrides();

const fixture = loadFixture<Fixture>(import.meta.url);
const { markers } = fixture;
const PENDING = ["pending", "in_progress", "running", "queued"];

/**
 * `cross-org-key`: every user key loses its org on the way to the store, so
 * the cell a run reads is the user's in every org — the key derivation
 * without the org. Done at the store boundary so the product code is
 * untouched; it changes where data lands, never what the check reads.
 */
function dropOrgFromUserKeys(stores: StoreRegistry): StoreRegistry {
  /** Split on unescaped `:`, keeping each part's escaped spelling. */
  const parts = (key: string): string[] => {
    const out: string[] = [];
    let current = "";
    for (let i = 0; i < key.length; i += 1) {
      const ch = key[i]!;
      if (ch === "\\") {
        current += ch + (key[i + 1] ?? "");
        i += 1;
      } else if (ch === ":") {
        out.push(current);
        current = "";
      } else current += ch;
    }
    out.push(current);
    return out;
  };
  const strip = (key: string): string => {
    const p = parts(key);
    return p[1] === "~org" ? [p[0], ...p.slice(3)].join(":") : key;
  };
  const byKey = <T extends object>(store: T): T =>
    new Proxy(store, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (typeof value !== "function") return value;
        return (key: unknown, ...rest: unknown[]) => value.call(target, typeof key === "string" ? strip(key) : key, ...rest);
      },
    });
  const byScope = <T extends object>(store: T): T =>
    new Proxy(store, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (typeof value !== "function") return value;
        return (scope: unknown, scopeId: unknown, ...rest: unknown[]) =>
          value.call(target, scope, scope === "user" && typeof scopeId === "string" ? strip(scopeId) : scopeId, ...rest);
      },
    });
  return new Proxy(stores, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop === "user") return byKey(value as object);
      if (prop === "resourceState" || prop === "content") return byScope(value as object);
      return value;
    },
  });
}

function host(stores: StoreRegistry): Router {
  const registry = createFlowRegistry();
  registry.register(notesApp() as unknown as FlowInstance);
  return createFlowApiRouter({ registry, stores, resolvePrincipal: verified.resolvePrincipal, runtimeConfig: { logger: silentLogger } } as never);
}

async function call(router: Router, method: "GET" | "POST", path: string[], who: Who, body?: unknown): Promise<{ status: number; json: any }> {
  const res = await createInProcessFetch(router)(`http://goal/api/flows/${path.map(encodeURIComponent).join("/")}`, {
    method,
    headers: { "content-type": "application/json", "x-verified-user": who.user, "x-verified-org": who.org },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, json: text.length > 0 ? JSON.parse(text) : undefined };
}

/** Open a session, run one action, wait for it to settle, recording a run that didn't under `tag`; the session id. */
async function runOnce(router: Router, who: Who, action: "save" | "read", input: unknown, tag: string, { check, until }: LegContext): Promise<string> {
  const opened = await call(router, "POST", [FLOW_ID, "sessions"], who, { userId: who.user });
  if (opened.status !== 201) throw new Error(`${tag}: open session expected 201, got ${opened.status} ${JSON.stringify(opened.json)}`);
  const sessionId = opened.json.session.id as string;
  const posted = await call(router, "POST", [FLOW_ID, sessionId, "actions", action], who, { userId: who.user, input });
  check(tag, posted.status === 202, `${action} expected 202, got ${posted.status}`);
  const status = await until(
    async () => (await call(router, "GET", [FLOW_ID, "requests", posted.json?.request?.id, "status"], who)).json?.status as string | undefined,
    (s) => s !== undefined && !PENDING.includes(s),
    { every: 10 },
  );
  check(tag, status === "completed", PENDING.includes(status ?? "") ? `${action} did not settle` : `${action} ended ${status}`);
  return sessionId;
}

/** Everything one caller gets back: by a run, the state route and the resource routes. */
async function view(router: Router, who: Who, tag: string, ctx: LegContext) {
  const sessionId = await runOnce(router, who, "read", {}, tag, ctx);
  const seen = await call(router, "GET", ["sessions", sessionId, "resources", "seen"], who);
  const run = (seen.json?.items?.[0]?.clientData ?? {}) as { state?: string | null; shared?: string[]; isolated?: string[] };
  const state = await call(router, "GET", ["sessions", sessionId, "state"], who);
  const shared = await call(router, "GET", ["sessions", sessionId, "resources", "notes"], who);
  const isolated = await call(router, "GET", ["sessions", sessionId, "resources", "scratch"], who);
  for (const [name, res] of [["state", state], ["notes", shared], ["scratch", isolated]] as const) {
    ctx.check(tag, res.status === 200, `${name} route expected 200, got ${res.status}`);
  }
  return {
    run,
    stateRoute: JSON.stringify(state.json?.clientData?.user ?? null),
    sharedRoute: JSON.stringify(shared.json ?? null),
    isolatedRoute: JSON.stringify(isolated.json ?? null),
  };
}

await goal("user-scope › it keeps a user's data in the org it was saved in", { model: "n/a", issue: "FIX-1790" })
  .control("cross-org-key", { mustFail: ["b:globex-shared"], alsoRed: ["b:globex-state", "b:globex-isolated"] })
  .setup(async (ctx) => {
    const file = join(ctx.scratch, "goal.db");
    const open = () => createSQLiteStores({ filename: file }) as unknown as StoreRegistry & { close(): void };
    const serve = (stores: StoreRegistry) => host(ctx.control === "cross-org-key" ? dropOrgFromUserKeys(stores) : stores);

    // Alice saves in Acme.
    const saved = open();
    await runOnce(serve(saved), { user: fixture.alice, org: fixture.acme }, "save", markers, "save", ctx);
    // Nothing below is served from the context that wrote it.
    saved.close();
    const stores = open();
    ctx.defer(() => stores.close());
    return { router: serve(stores) };
  })
  .leg("a", "her next Acme run reads back all three", async (ctx) => {
    const { router, check, equal, includes, evidence } = ctx;
    const a = await view(router, { user: fixture.alice, org: fixture.acme }, "settled", ctx);
    equal("run-state", a.run.state, markers.state, "the run's user state");
    check("run-shared", a.run.shared?.includes(markers.shared) === true, `missing ${markers.shared}`);
    check("run-isolated", a.run.isolated?.includes(markers.isolated) === true, `missing ${markers.isolated}`);
    includes("state-route", a.stateRoute, markers.state, "GET /state");
    includes("shared-route", a.sharedRoute, markers.shared, "GET /resources/notes");
    includes("isolated-route", a.isolatedRoute, markers.isolated, "GET /resources/scratch");
    evidence(`Alice in ${fixture.acme} read back all three markers by a run, /state and both resource routes`);
  })
  .leg("b", "Alice in Globex and Bob in Acme read none", async (ctx) => {
    const { router, check, evidence } = ctx;
    const callers = [
      [{ user: fixture.alice, org: fixture.globex }, "globex"],
      [{ user: fixture.bob, org: fixture.acme }, "bob"],
    ] as const;
    for (const [who, tag] of callers) {
      const b = await view(router, who, `${tag}-settled`, ctx);
      const seenByRun = [b.run.state ?? "", ...(b.run.shared ?? []), ...(b.run.isolated ?? [])].join(" ");
      const all = [seenByRun, b.stateRoute, b.sharedRoute, b.isolatedRoute];
      const reads = (marker: string) => all.some((text) => text.includes(marker));
      check(`${tag}-shared`, !reads(markers.shared), `${who.user}@${who.org} reads Alice's shared marker`);
      check(`${tag}-state`, !reads(markers.state), `${who.user}@${who.org} reads Alice's user state`);
      check(`${tag}-isolated`, !reads(markers.isolated), `${who.user}@${who.org} reads Alice's flow-isolated marker`);
      // A read that saw nothing because it never ran proves nothing.
      check(`${tag}-ran`, b.run.shared !== undefined, "the read run recorded nothing");
    }
    evidence(`Alice in ${fixture.globex} and Bob in ${fixture.acme} read none of the three by a run, /state or the resource routes`);
  })
  .run();
