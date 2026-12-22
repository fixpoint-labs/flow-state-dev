/**
 * Goal check — two copies of one flow keep their private user and org data to
 * themselves, across a restart, while what they explicitly share stays shared.
 *
 * Real path, no mocking, no model, out of CI. See goal.md for the contract.
 * Built on the goal DSL: setup opens on-disk SQLite stores the legs share;
 * legs a–d are goal.md's Signal (a)–(d).
 *
 * Run: pnpm tsx goals/flow-instances/keeps-private-data-with-the-copy/run.mts
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFlowApiRouter, createFlowRegistry, type StoreRegistry } from "@flow-state-dev/engine";
import { createSQLiteStores } from "@flow-state-dev/store-sqlite/host";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { loadFixture, waitForRequestStatus, silentLogger, stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { REVIEW_KIND, digestDefinition, reviewDefinition } from "./fixtures/reviewer";

type Copy = { id: string; marker: string };
type Fixture = {
  userId: string;
  orgId: string;
  shared: string;
  east: Copy;
  west: Copy;
  singleton: Copy;
};

stripIntentOverrides();

const fixture = loadFixture<Fixture>(import.meta.url);
/** The user's cell in the org: every flow keeps their user data in it, plus the copy when private. */
const userCell = `${fixture.userId}:~org:${fixture.orgId}`;

const east = () => reviewDefinition({ id: fixture.east.id }) as unknown as FlowInstance;
const west = () => reviewDefinition({ id: fixture.west.id }) as unknown as FlowInstance;
const digest = () => digestDefinition() as unknown as FlowInstance;

function host(stores: StoreRegistry, ...flows: FlowInstance[]) {
  const registry = createFlowRegistry();
  registry.registerMany(flows);
  // A verified principal naming the fixture's user and org: the server never
  // takes the org from a request body, so without a resolver every run would
  // be in the default org rather than the one the fixture names.
  const resolvePrincipal = () => ({ userId: fixture.userId, orgId: fixture.orgId });
  return createFlowApiRouter({ registry, stores, resolvePrincipal, runtimeConfig: { logger: silentLogger } } as never);
}

type Router = ReturnType<typeof createFlowApiRouter>;

async function act(
  router: Router,
  address: string,
  sessionId: string,
  input: { marker: string; share: string | null },
): Promise<Response> {
  const path = [address, sessionId, "actions", "run"];
  return router.POST(
    new Request(`http://goal/api/flows/${path.join("/")}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: fixture.userId, orgId: fixture.orgId, input }),
    }),
    { params: { path } },
  );
}

/** Every cell East owns, as one comparable snapshot. */
async function eastCells(stores: StoreRegistry): Promise<unknown> {
  const key = `${userCell}:${fixture.east.id}`;
  return {
    user: (await stores.user.get(key))?.state,
    org: (await stores.org.get(`${fixture.orgId}:${fixture.east.id}`))?.state,
    resources: await stores.resourceState.getAll("user", key),
    content: await stores.content.getAll("user", key),
  };
}

async function get(router: Router, path: string[]): Promise<{ status: number; body: unknown }> {
  const res = await router.GET(new Request(`http://goal/api/flows/${path.join("/")}`), {
    params: { path },
  });
  return { status: res.status, body: await res.json() };
}

/** The `/state` route's client view of the two scope-state markers. */
async function markersFromState(
  router: Router,
  sessionId: string,
): Promise<{ user: unknown; org: unknown; status: number }> {
  const { status, body } = await get(router, ["sessions", sessionId, "state"]);
  const data = (body as { clientData?: { user?: { marker?: unknown }; org?: { marker?: unknown } } }).clientData;
  return { status, user: data?.user?.marker, org: data?.org?.marker };
}

/** A single resource's rendered content through the public read route. */
async function content(router: Router, sessionId: string, ref: string[]): Promise<unknown> {
  const { body } = await get(router, ["sessions", sessionId, "resources", ...ref, "content"]);
  return (body as { content?: unknown }).content;
}

const close = (stores: StoreRegistry) => (stores as unknown as { close(): void }).close();
const sessions = { east: "s_east", west: "s_west", digest: "s_digest" };

await goal("flow-instances › it keeps private data with the copy that wrote it", { model: "n/a", issue: "FIX-1323" })
  .setup(({ defer }) => {
    const dir = mkdtempSync(join(tmpdir(), "fsd-private-per-copy-"));
    const dbFile = join(dir, "goal.db");
    // Leg b reopens the file, so the stores the legs read live in one holder.
    const db = { stores: createSQLiteStores({ filename: dbFile }) as unknown as StoreRegistry };
    defer(() => close(db.stores));
    return { db, dbFile };
  })
  .leg("a", "both copies and the singleton write through the real router", async ({ db, check, evidence }) => {
    const { stores } = db;
    const router = host(stores, east(), west(), digest());
    // East writes the shared row; West and the singleton leave it alone, so a
    // later read proves they SEE it rather than having written it themselves.
    const runs = [
      { copy: fixture.east, session: sessions.east, share: fixture.shared as string | null },
      { copy: fixture.west, session: sessions.west, share: null },
      { copy: fixture.singleton, session: sessions.digest, share: null },
    ];
    for (const { copy, session, share } of runs) {
      const res = await act(router, copy.id, session, { marker: copy.marker, share });
      const body = (await res.json()) as { request?: { id: string } };
      check("accepted", res.status === 202, `${copy.id}: expected 202, got ${res.status}`);
      const status = await waitForRequestStatus(stores, body.request?.id ?? "");
      check("completed", status === "completed", `${copy.id}: request ended ${status}`);
    }
    evidence("both copies and a singleton wrote through the HTTP action route");
  })
  .leg("b", "after reopening the store, each copy reads back its own data and all three read the shared resource", async ({ db, dbFile, check, evidence }) => {
    close(db.stores);
    db.stores = createSQLiteStores({ filename: dbFile }) as unknown as StoreRegistry;
    const router = host(db.stores, east(), west(), digest());
    for (const { copy, session } of [
      { copy: fixture.east, session: sessions.east },
      { copy: fixture.west, session: sessions.west },
      { copy: fixture.singleton, session: sessions.digest },
    ]) {
      const seen = await markersFromState(router, session);
      check("state", seen.status === 200, `${copy.id}: /state returned ${seen.status}`);
      check("state", seen.user === copy.marker && seen.org === copy.marker, `${copy.id}: /state shows user=${String(seen.user)} org=${String(seen.org)}`);
      const notes = await content(router, session, ["notes"]);
      check("resource", notes === `notes:${copy.marker}`, `${copy.id}: notes content is ${String(notes)}`);
      const report = await content(router, session, ["files", "report"]);
      check("collection", report === `report:${copy.marker}`, `${copy.id}: files/report content is ${String(report)}`);
      // The opt-out resource: one row, written once by East, read by all three.
      const directory = await content(router, session, ["directory"]);
      check("shared", directory === `directory:${fixture.shared}`, `${copy.id}: shared directory content is ${String(directory)}`);
    }
    evidence("after reopening the store, each copy read back its own scope state, resource and collection member, and all three read the one shared resource");
  })
  .leg("c", "on disk, each copy has a private cell at its own id, nothing sits under the bare kind, and the shared row was written once", async ({ db, check, evidence }) => {
    const { stores } = db;
    const userState = async (key: string) => (await stores.user.get(key))?.state as { marker?: unknown } | undefined;
    const orgState = async (key: string) => (await stores.org.get(key))?.state as { marker?: unknown } | undefined;
    for (const copy of [fixture.east, fixture.west, fixture.singleton]) {
      const u = await userState(`${userCell}:${copy.id}`);
      const o = await orgState(`${fixture.orgId}:${copy.id}`);
      check("cells", u?.marker === copy.marker, `${copy.id}: user cell holds ${JSON.stringify(u)}`);
      check("cells", o?.marker === copy.marker, `${copy.id}: org cell holds ${JSON.stringify(o)}`);
      const notes = await stores.resourceState.get("user", `${userCell}:${copy.id}`, "notes");
      check("cells", (notes?.state as { text?: string } | undefined)?.text === copy.marker, `${copy.id}: notes cell holds ${JSON.stringify(notes?.state)}`);
    }
    // Nothing was ever filed under the bare kind: that address is the one the
    // old key rule used, and a copy still writing there is the whole bug.
    check("bare", (await stores.user.get(`${userCell}:${REVIEW_KIND}`)) === undefined, `a user cell exists at the bare kind ${REVIEW_KIND}`);
    check("bare", (await stores.org.get(`${fixture.orgId}:${REVIEW_KIND}`)) === undefined, `an org cell exists at the bare kind ${REVIEW_KIND}`);
    // The shared resource is one row in the user's cell, not one per copy.
    const shared = await stores.resourceState.get("user", userCell, "directory");
    check("shared", (shared?.state as { entry?: string } | undefined)?.entry === fixture.shared, `shared directory row holds ${JSON.stringify(shared?.state)}`);
    check("shared", shared?.version === 1, `shared directory was written ${shared?.version} times, expected once`);
    evidence("on disk: one private cell per copy at its own id, nothing under the bare kind, and a single shared row written once");
  })
  .leg("d", "West cannot enter East's session, and reads nothing of East's", async ({ db, check, evidence }) => {
    const { stores } = db;
    const router = host(stores, east(), west(), digest());
    const cellsBefore = await eastCells(stores);
    const refused = await act(router, fixture.west.id, sessions.east, {
      marker: "west-should-never-land",
      share: null,
    });
    const body = (await refused.json()) as { error?: string };
    check("refused", refused.status === 409 && body.error === "wrong-instance-session", `West on East's session: expected 409 wrong-instance-session, got ${refused.status} ${body.error}`);
    // A refusal that follows an effect is not a refusal: East's cells must be
    // byte-identical, not merely still present.
    check("unchanged", JSON.stringify(cellsBefore) === JSON.stringify(await eastCells(stores)), "West's refused entry changed East's private data");

    // And a host that never registered East cannot serve East's session at all.
    const westOnly = host(stores, west());
    const { status, body: stateBody } = await get(westOnly, ["sessions", sessions.east, "state"]);
    check("read", status !== 200, "a West-only host served East's session state");
    check("unchanged", JSON.stringify(cellsBefore) === JSON.stringify(await eastCells(stores)), "the refused read changed East's private data");
    evidence(
      `West was refused on East's session (409 ${String(body.error)}) and a West-only host refused to read it ` +
        `(${status} ${String((stateBody as { error?: string }).error)}), with East's cells unchanged throughout`,
    );
  })
  .run();
