/**
 * Goal check — a team's own worker flow replaces ours, for every worker on
 * the roster.
 *
 * Three worker records. Two name no flow at all and one names `agent`
 * explicitly, so all three would run on the built-in. The app hands the
 * installation its own flow under `agent`, and every one of them runs on the
 * app's flow instead: one registered copy, checked worker by worker, because
 * one-worker-right-and-the-rest-ours is the failure a single assertion misses.
 *
 * Each worker's session is created naming it, through the real HTTP route,
 * and runs to completion there; a block nested inside the action reads the
 * turn's worker and records its own record's instructions and `desk`, a
 * setting only the caller's flow declares.
 *
 * Real path, no mocking, no model. See goal.md for the contract.
 *
 * Built on the goal DSL: setup hires the roster (a refusal is kept, not
 * thrown, so leg a can grade it), leg a grades the copies registered, and
 * leg b runs every worker through the HTTP route.
 *
 * Run: pnpm tsx goals/workforce-workers/a-callers-own-agent-wins-every-worker/run.mts
 * Control: GOAL_CONTROL=builtin-agent (the app passes no flow of its own) must FAIL a:installed:
 *   the built-in declares no `desk`, so every worker is refused before anything registers, each named.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFlowApiRouter, createFlowRegistry, type StoreRegistry, createInProcessFetch } from "@flow-state-dev/engine";
import { createSQLiteStores } from "@flow-state-dev/store-sqlite/host";
import { AGENT_FLOW, workerFlow, type WorkerManifest } from "@flow-state-dev/workforce";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { installWorkers, loadFixture, waitForRequestStatus, silentLogger, stripIntentOverrides, workforceTree } from "../../lib/index.mts";
import { errorText } from "@flow-state-dev/core/helpers";
import { goal } from "../../lib/goal.mts";
import { defineCallerAgent } from "./fixtures/flows";

type Worker = {
  id: string;
  description: string;
  desk: string;
  body: string;
  /** Whether the record writes `flow: agent` or leaves the key out entirely. */
  namesTheKind: boolean;
};
type Fixture = { userId: string; note: string; roster: Worker[] };

stripIntentOverrides();

const fixture = loadFixture<Fixture>(import.meta.url);

/**
 * The roster, hand-built and written as a folder the workforce kit reads. The
 * loader path is the sibling goal's subject; what this one grades is which
 * flow each record ends up on.
 */
function records(): WorkerManifest[] {
  return fixture.roster.map((worker) => ({
    id: worker.id,
    declared: {
      description: worker.description,
      desk: worker.desk,
      // The two shapes that must land on the same flow: an absent key, and the
      // name written out.
      ...(worker.namesTheKind ? { flow: AGENT_FLOW } : {})
    },
    body: worker.body
  }));
}

type Router = ReturnType<typeof createFlowApiRouter>;

function host(stores: StoreRegistry, flows: FlowInstance[]): Router {
  const registry = createFlowRegistry();
  registry.registerMany(flows);
  return createFlowApiRouter({ registry, stores, runtimeConfig: { logger: silentLogger } } as never);
}

async function call(router: Router, method: "GET" | "POST", path: string[], body?: unknown): Promise<Response> {
  return createInProcessFetch(router)(`http://goal/api/flows/${path.join("/")}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
}

await goal("workforce-workers › a caller's own agent wins every worker", { model: "n/a", issue: "FIX-1788" })
  // The app hands the installation no flow of its own, so `agent` is the built-in.
  .control("builtin-agent", { mustFail: ["a:installed"] })
  .setup(async ({ control, defer }) => {
    let copies: FlowInstance[] = [];
    let refused: string | undefined;
    try {
      ({ copies } = await installWorkers(
        workforceTree(records()),
        control === "builtin-agent" ? {} : { [AGENT_FLOW]: workerFlow(defineCallerAgent) }
      ));
    } catch (error) {
      refused = errorText(error);
    }
    const stores = createSQLiteStores({ filename: join(mkdtempSync(join(tmpdir(), "fsd-caller-agent-")), "goal.db") }) as unknown as StoreRegistry;
    defer(() => (stores as unknown as { close(): void }).close());
    return { copies, refused, stores };
  })
  .leg("a", "one copy of `agent` is registered, and it is the caller's", ({ copies, refused, check, evidence }) => {
    if (!check("installed", refused === undefined, `the roster was refused: ${refused}`)) return;
    const agents = copies.filter((copy) => copy.kind === AGENT_FLOW);
    check("one-copy", agents.length === 1 && agents[0]!.id === AGENT_FLOW, `${agents.length} copies of "${AGENT_FLOW}" registered (${agents.map((c) => c.id).join(", ")}), wanted one, at its kind`);
    check("no-worker-copy", !copies.some((copy) => fixture.roster.some((w) => w.id === copy.id)), "a copy was registered at a worker's id");
    evidence(`one call registered ${agents.length} copy of "${AGENT_FLOW}" for ${fixture.roster.length} workers`);
  })
  .leg("b", "every worker runs on it, as itself", async ({ copies, refused, stores, check, fail, evidence }) => {
    // Nothing registered: leg a has named the refusal.
    if (refused !== undefined) return;
    const router = host(stores, copies);
    for (const worker of fixture.roster) {
      const sessionId = `s_${worker.id.replace(/\W/g, "_")}`;
      const created = await call(router, "POST", [AGENT_FLOW, "sessions"], {
        userId: fixture.userId,
        sessionId,
        state: { workerId: worker.id }
      });
      if (created.status !== 201) {
        fail("created", `${worker.id}: its session was not created: ${created.status} ${await created.text()}`);
        continue;
      }
      const res = await call(router, "POST", [AGENT_FLOW, sessionId, "actions", "run"], {
        userId: fixture.userId,
        input: { note: fixture.note }
      });
      if (res.status !== 202) {
        fail("accepted", `${worker.id}: expected 202 from the "${AGENT_FLOW}" copy, got ${res.status}: ${await res.text()}`);
        continue;
      }
      const body = (await res.json()) as { request?: { id: string } };
      const status = await waitForRequestStatus(stores, body.request?.id ?? "");
      check("completed", status === "completed", `${worker.id}: request ended ${String(status)}`);
      const state = await call(router, "GET", ["sessions", sessionId, "state"]);
      const ran = ((await state.json()) as {
        clientData?: { session?: { instructions?: string | null; desk?: string | null; runs?: number } };
      }).clientData?.session;
      check("instructions", (ran?.instructions ?? "").trim() === worker.body.trim(), `${worker.id}: its nested block saw instructions ${JSON.stringify(ran?.instructions)}`);
      check("desk", ran?.desk === worker.desk, `${worker.id}: its nested block saw desk ${JSON.stringify(ran?.desk)}, wanted ${JSON.stringify(worker.desk)} — this turn did not run on the caller's flow`);
    }
    const named = fixture.roster.filter((w) => w.namesTheKind).length;
    evidence(
      `every worker — ${named} naming the flow and ${fixture.roster.length - named} naming none — ran on the caller's copy through the real HTTP route, its own record's body arriving as \`instructions\` and its \`desk\` with it`
    );
  })
  .run();
