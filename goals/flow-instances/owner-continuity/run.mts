/**
 * Goal check — two copies of one flow keep their own saved work, across a
 * restart, over HTTP, the CLI, and the queue worker's job processor.
 *
 * Real path, no mocking, no model, out of CI. See goal.md for the contract.
 * Built on the goal DSL: setup opens on-disk SQLite stores the legs share;
 * legs a–e are goal.md's Signal (a)–(e).
 *
 * Run: pnpm tsx goals/flow-instances/owner-continuity/run.mts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UnrecoverableError } from "bullmq";
import type { Job } from "bullmq";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { createFlowApiRouter, createFlowRegistry, type StoreRegistry } from "@flow-state-dev/engine";
import { createFlowJobProcessor } from "@flow-state-dev/bullmq";
import type { FlowJobData } from "@flow-state-dev/bullmq";
import { createSQLiteStores } from "@flow-state-dev/store-sqlite/host";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { REPO_ROOT, intentFreeEnv, loadFixture, waitForRequestStatus, silentLogger, stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { REVIEW_KIND, reviewInstance } from "./fixtures/review";

type Copy = { id: string; marker: string };
type Fixture = { east: Copy; west: Copy };

stripIntentOverrides();

const fixture = loadFixture<Fixture>(import.meta.url);
const USER = "u_goal";

function host(stores: StoreRegistry, ...flows: FlowInstance[]) {
  const registry = createFlowRegistry();
  registry.registerMany(flows);
  return {
    registry,
    router: createFlowApiRouter({ registry, stores, runtimeConfig: { logger: silentLogger } } as never),
  };
}

type Router = ReturnType<typeof createFlowApiRouter>;

async function act(router: Router, address: string, sessionId: string): Promise<Response> {
  return router.POST(
    new Request(`http://goal/api/flows/${address}/${sessionId}/actions/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: USER, input: {} }),
    }),
    { params: { path: [address, sessionId, "actions", "run"] } },
  );
}

async function owned(stores: StoreRegistry, sessionId: string) {
  const session = await stores.session.get(sessionId);
  return { marker: session?.state.marker, flowId: session?.flowId, flowKind: session?.flowKind };
}

/** Run the real CLI over the discovery path, from a scratch cwd. */
function cli(cwd: string, args: string[]): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(
      join(REPO_ROOT, "node_modules", ".bin", "tsx"),
      [join(REPO_ROOT, "packages", "fsdev", "src", "bin.ts"), ...args],
      { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: intentFreeEnv(process.env) },
    );
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { status: e.status ?? 1, stdout: String(e.stdout ?? ""), stderr: String(e.stderr ?? "") };
  }
}

const close = (stores: StoreRegistry) => (stores as unknown as { close(): void }).close();
const east = () => reviewInstance(fixture.east.id, fixture.east.marker) as unknown as FlowInstance;
const west = () => reviewInstance(fixture.west.id, fixture.west.marker) as unknown as FlowInstance;
const sEast = "s_east";
const sWest = "s_west";

await goal("flow-instances › it keeps saved work with the instance that created it", { model: "n/a", issue: "FIX-1322" })
  .setup(({ defer }) => {
    const dir = mkdtempSync(join(tmpdir(), "fsd-owner-continuity-"));
    const dbFile = join(dir, "goal.db");
    // Leg b reopens the file, so the stores the legs read live in one holder.
    const db = { stores: createSQLiteStores({ filename: dbFile }) as unknown as StoreRegistry };
    defer(() => close(db.stores));
    return { db, dbFile };
  })
  .leg("a", "over HTTP, A and B each write their own marker and owner; the bare kind is 404", async ({ db, check, evidence }) => {
    const { stores } = db;
    const { router } = host(stores, east(), west());
    for (const [copy, session] of [[fixture.east, sEast], [fixture.west, sWest]] as const) {
      const res = await act(router, copy.id, session);
      const body = (await res.json()) as { request?: { id: string; flowId?: string } };
      check("accepted", res.status === 202, `${copy.id}: expected 202, got ${res.status}`);
      check("owner", body.request?.flowId === copy.id, `${copy.id}: response flowId ${body.request?.flowId}`);
      const status = await waitForRequestStatus(stores, body.request?.id ?? "");
      check("completed", status === "completed", `${copy.id}: request ended ${status}`);
      const o = await owned(stores, session);
      check("owner", o.marker === copy.marker && o.flowId === copy.id && o.flowKind === REVIEW_KIND, `${copy.id}: session ${session} holds ${JSON.stringify(o)}`);
      const record = await stores.request.get(body.request?.id ?? "");
      check("owner", record?.flowId === copy.id, `${copy.id}: request record flowId ${record?.flowId}`);
    }
    const bare = await act(router, REVIEW_KIND, "s_bare");
    check("bare", bare.status === 404, `bare kind: expected 404, got ${bare.status}`);
    evidence("HTTP: A and B each wrote their own marker and owner; the bare kind was 404");
  })
  .leg("b", "after a restart with B removed, A stays A, and a B-only host refuses A's session with nothing changed", async ({ db, dbFile, check, evidence }) => {
    close(db.stores);
    db.stores = createSQLiteStores({ filename: dbFile }) as unknown as StoreRegistry;
    const { stores } = db;
    {
      const { router } = host(stores, east());
      const again = await act(router, fixture.east.id, sEast);
      const body = (await again.json()) as { request?: { id: string } };
      check("reentry", again.status === 202, `restart: A re-entry expected 202, got ${again.status}`);
      check("reentry", (await waitForRequestStatus(stores, body.request?.id ?? "")) === "completed", "restart: A re-entry did not complete");
      const o = await owned(stores, sEast);
      check("reentry", o.marker === fixture.east.marker && o.flowId === fixture.east.id, `restart: A's session drifted to ${JSON.stringify(o)}`);
    }
    {
      const { router } = host(stores, west());
      const before = await owned(stores, sEast);
      const refused = await act(router, fixture.west.id, sEast);
      const body = (await refused.json()) as { error?: string };
      check("refused", refused.status === 409 && body.error === "wrong-instance-session", `B on A's session: expected 409 wrong-instance-session, got ${refused.status} ${body.error}`);
      const after = await owned(stores, sEast);
      check("unchanged", JSON.stringify(before) === JSON.stringify(after), "B's refusal changed A's session");
      check("unchanged", !(await stores.request.list({ sessionId: sEast })).some((r) => r.flowId !== fixture.east.id), "a request under A's session is not A's");
    }
    evidence("restart: A stayed A with B gone; a B-only host refused A's session with nothing changed");
  })
  .leg("c", "the owner's host reads A's session state route", async ({ db, check }) => {
    const { router } = host(db.stores, east());
    const state = await router.GET(new Request(`http://goal/api/flows/sessions/${sEast}/state`), {
      params: { path: ["sessions", sEast, "state"] },
    });
    check("state", state.status === 200, `state route on the owner: ${state.status}`);
  })
  .leg("d", "through the CLI, both ids run their own copy, the bare kind is refused naming both, and B cannot re-enter A's session", async ({ check, evidence }) => {
    const cwd = mkdtempSync(join(tmpdir(), "fsd-owner-continuity-cli-"));
    const flowDir = join(REPO_ROOT, "goals", "flow-instances", "owner-continuity", "fixtures", "flows");
    const run = (address: string, session: string) =>
      cli(cwd, ["run", address, "run", "--flow-dir", flowDir, "-i", "{}", "--session", session, "--no-config", "--quiet"]);
    const lastLine = (out: string) => out.trim().split("\n").filter(Boolean).pop() ?? "";

    const a = run(fixture.east.id, "cli_s_a");
    const aDone = JSON.parse(lastLine(a.stdout) || "{}") as { type?: string; output?: { marker?: string } };
    check("a", a.status === 0 && aDone.type === "flow_complete" && aDone.output?.marker === "east-ran", `cli A: status ${a.status}, last event ${lastLine(a.stdout)} ${a.stderr.slice(0, 200)}`);
    const b = run(fixture.west.id, "cli_s_b");
    const bDone = JSON.parse(lastLine(b.stdout) || "{}") as { type?: string; output?: { marker?: string } };
    check("b", b.status === 0 && bDone.output?.marker === "west-ran", `cli B: status ${b.status}`);

    const bare = run(REVIEW_KIND, "cli_s_bare");
    check("bare", bare.status !== 0 && bare.stderr.includes(fixture.east.id) && bare.stderr.includes(fixture.west.id), `cli bare kind: status ${bare.status}, stderr ${bare.stderr.slice(0, 200)}`);
    const foreign = run(fixture.west.id, "cli_s_a");
    const refusal = `${foreign.stdout}${foreign.stderr}`;
    check("refused", foreign.status !== 0 && refusal.includes(`belongs to flow instance "${fixture.east.id}", not "${fixture.west.id}"`), `cli B on A's session: status ${foreign.status} ${foreign.stderr.slice(0, 200)}`);
    // Read the session from the CLI's default local SQLite store.
    const cliStores = createSQLiteStores({ filename: join(cwd, ".flow-state", "data", "fsdev", "fsdev.db") });
    try {
      const record = await cliStores.session.get("cli_s_a");
      check("unchanged", record?.state.marker === "east-ran" && record.flowId === fixture.east.id, `cli: A's session on disk is ${JSON.stringify(record)}`);
    } finally {
      cliStores.close();
    }
    evidence("CLI: both ids ran their own copy, the bare kind was refused naming both, B could not re-enter A's session");
  })
  .leg("e", "the queue job processor runs A's job as A and refuses B's job on A's session unrecoverably, writing nothing", async ({ db, check, evidence }) => {
    const { stores } = db;
    const registry = createFlowRegistry();
    registry.registerMany([east(), west()]);
    const process_ = createFlowJobProcessor({ registry, stores, runtimeConfig: { logger: silentLogger } as never });
    const job = (data: Omit<FlowJobData, "orgId">): Job<FlowJobData> =>
      ({ id: `job_${data.requestId}`, data: { ...data, orgId: DEFAULT_ORG_ID }, attemptsMade: 0, opts: { attempts: 3 } }) as unknown as Job<FlowJobData>;

    await process_(job({ flowKind: fixture.east.id, actionName: "run", input: {}, userId: USER, sessionId: "q_s_a", requestId: "req_q_a" }));
    const qa = await owned(stores, "q_s_a");
    check("a", qa.marker === fixture.east.marker && qa.flowId === fixture.east.id, `queue A: ${JSON.stringify(qa)}`);

    const before = await owned(stores, sEast);
    let refusal: unknown;
    try {
      await process_(job({ flowKind: fixture.west.id, actionName: "run", input: {}, userId: USER, sessionId: sEast, requestId: "req_q_b" }));
    } catch (err) {
      refusal = err;
    }
    check("refused", refusal instanceof UnrecoverableError, `queue B on A's session: expected UnrecoverableError, got ${String(refusal)}`);
    check("unchanged", JSON.stringify(before) === JSON.stringify(await owned(stores, sEast)), "queue refusal changed A's session");
    check("unchanged", (await stores.request.get("req_q_b")) === undefined, "queue refusal wrote a request record");
    evidence("queue processor: A's job ran A; B's job on A's session failed unrecoverably with nothing written");
  })
  .run();
