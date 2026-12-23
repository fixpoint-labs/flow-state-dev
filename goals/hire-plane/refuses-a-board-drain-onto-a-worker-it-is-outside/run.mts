/**
 * Goal check — a board drain cannot hand a claimed row to a hired seat its
 * session is outside, on the HTTP router, with no model.
 *
 * See goal.md for the contract, including the source-revert control.
 *
 * Built on the goal DSL: legs a to d, each on a fresh process (`boot`); leg d
 * reads leg b's process, which stays up until the run ends.
 *
 * Run: pnpm tsx goals/hire-plane/refuses-a-board-drain-onto-a-worker-it-is-outside/run.mts
 */
import {
  defineFlow,
  defineResourceCollection,
  dispatcher,
  handler,
  type FlowInstance,
} from "@flow-state-dev/core";
import { createFlowState, inMemoryStores, createInProcessFetch } from "@flow-state-dev/engine";
import type { ResourceCollectionRef } from "@flow-state-dev/core/types";
import { taskSettledEntry } from "@flow-state-dev/orchestration";
import { taskBoard, taskWorkerInputSchema } from "@flow-state-dev/orchestration/task-board";
import {
  defineTaskCollection,
  type Task,
  type TaskWorkerInput,
} from "@flow-state-dev/orchestration/tasks";
import { z } from "zod";
import { loadFixture } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";

type Fixture = {
  ownerOrg: string;
  otherOrg: string;
  ownerUser: string;
  peerUser: string;
  foreignUser: string;
  orgWorker: string;
  privateSeat: string;
  unregisteredSeat: string;
  marker: string;
};

type Who = { user: string; org: string };

const fixture = loadFixture<Fixture>(import.meta.url);
const BOARD_ID = "org-work";
const LEDGER_ID = "org-work-ledger";
const ROWS = { org: "t-org-seat", private: "t-private-seat", ghost: "t-unregistered" } as const;

const verified = {
  resolvePrincipal: (context: { request?: Request }) => {
    const userId = context.request?.headers.get("x-verified-user");
    const orgId = context.request?.headers.get("x-verified-org");
    return userId && orgId ? { userId, orgId } : null;
  },
};

const seen = defineResourceCollection({
  pattern: "seen/*",
  scope: "org",
  stateSchema: z.object({ seat: z.string(), as: z.string(), marker: z.string().nullable() }),
});

/** One org-scoped ledger: the same logical board on the board flow and on the seat. */
const ledger = () => defineTaskCollection({ id: LEDGER_ID, scope: "org" });

/** The seat's worker writes the seat's configured marker, so a run is visible in the store. */
const seatWork = handler({
  name: "seat-work",
  inputSchema: taskWorkerInputSchema,
  outputSchema: z.object({ handled: z.string() }),
  resources: { seen },
  execute: async (input: TaskWorkerInput, ctx) => {
    const seat = (ctx.flow as unknown as { id: string }).id;
    const { userId = "", orgId = "" } = ctx.session.identity;
    await (ctx.resources.seen as unknown as ResourceCollectionRef).create(`${input.taskId}-${userId}`, {
      seat,
      as: `${userId}@${orgId}`,
      marker: (ctx.flow.config as { marker?: string | null }).marker ?? null,
    });
    return { handled: input.taskId };
  },
});

/** Each flow here hands rows out, so it hears each ending; this goal grades the seat, not the notice. */
const heard = {
  onTaskSettled: taskSettledEntry({
    block: handler({ name: "goal-heard", inputSchema: z.unknown(), outputSchema: z.unknown(), execute: () => ({}) }),
  }),
};

const workerFlowName = defineFlow({
  kind: "seat",
  cardinality: "collection",
  configSchema: z.object({ marker: z.string().nullable().default(null) }),
  resources: { seen },
  // The seat's own board binds the claim gate on `work`; it holds no rows.
  actions: {
    drain: {
      block: taskBoard({
        name: "seat-board",
        boardId: BOARD_ID,
        mode: "delegation",
        collection: ledger(),
        workers: {
          work: dispatcher<TaskWorkerInput>({ name: "seat-hand-off", action: "work", session: "per-task" }),
        },
      }).drain,
    },
  },
  task: { actions: { work: { block: seatWork } } },
  internal: { actions: heard },
  authentication: verified,
});

const seatHandOff = (name: string, flowKind: string) =>
  dispatcher<TaskWorkerInput>({ name, flowKind, action: "work", session: "per-task" });

const orgBoard = taskBoard({
  name: "org-board",
  boardId: BOARD_ID,
  mode: "delegation",
  collection: ledger(),
  workers: {
    org: seatHandOff("to-org-seat", fixture.orgWorker),
    private: seatHandOff("to-private-seat", fixture.privateSeat),
    ghost: seatHandOff("to-unregistered-seat", fixture.unregisteredSeat),
  },
  initialTasks: [
    { id: ROWS.org, goal: "org seat work", assignee: "org", input: {} },
    { id: ROWS.private, goal: "private seat work", assignee: "private", input: {} },
    { id: ROWS.ghost, goal: "work for an address nobody holds", assignee: "ghost", input: {} },
  ],
});

const boardFlow = defineFlow({
  kind: "board",
  actions: { start: { block: orgBoard.drain } },
  internal: { actions: heard },
  authentication: verified,
});

const owner: Who = { user: fixture.ownerUser, org: fixture.ownerOrg };
const peer: Who = { user: fixture.peerUser, org: fixture.ownerOrg };
const foreign: Who = { user: fixture.foreignUser, org: fixture.otherOrg };

/** A fresh process per leg: the ledger is org-scoped, so a teammate's leg would see the owner's settled rows. */
const boot = async (fail: LegContext["fail"]) => {
  const state = createFlowState({
    flows: [boardFlow()],
    resolvePrincipal: verified.resolvePrincipal,
    stores: { default: { primary: inMemoryStores() } },
  });
  state.register(
    workerFlowName({ id: fixture.orgWorker, config: { marker: fixture.marker } }) as unknown as FlowInstance,
    { pin: { orgId: fixture.ownerOrg } },
  );
  state.register(
    workerFlowName({ id: fixture.privateSeat, config: { marker: fixture.marker } }) as unknown as FlowInstance,
    { pin: { orgId: fixture.ownerOrg, userId: fixture.ownerUser } },
  );
  const router = (await state.getRouter()) as {
    GET: (request: Request, ctx: { params: { path: string[] } }) => Promise<Response>;
    POST: (request: Request, ctx: { params: { path: string[] } }) => Promise<Response>;
  };
  const runtime = await state.getRuntime();

  const call = async (method: "GET" | "POST", path: string[], who: Who, body?: unknown) => {
    const response = await createInProcessFetch(router as never)(`http://goal/api/flows/${path.join("/")}`, {
        method,
        headers: {
          "content-type": "application/json",
          "x-verified-user": who.user,
          "x-verified-org": who.org,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const text = await response.text();
    return { status: response.status, json: text.length > 0 ? JSON.parse(text) : undefined };
  };

  const row = async (who: Who, taskId: string) =>
    (await runtime.stores.resourceState.get("org", who.org, `${LEDGER_ID}/${taskId}`))?.state as
      | Task
      | undefined;

  const markers = async (who: Who) =>
    Object.values(await runtime.stores.resourceState.getByPrefix("org", who.org, "seen/"))
      .map((r) => (r as unknown as { state: { seat: string; as: string; marker: string | null } }).state)
      .filter((s) => s.as === `${who.user}@${who.org}`);

  const mintedOn = async (who: Who, seat: string) =>
    (await runtime.stores.session.list({ userId: who.user, parentage: "all" })).filter(
      (record) => record.flowId === seat,
    ).length;

  /** Drain the board over HTTP as `who`, then wait until no handed-off row is in flight. */
  const drain = async (who: Who) => {
    const opened = await call("POST", ["board", "sessions"], who, { userId: who.user });
    if (opened.status !== 201) return fail("drain", `board open returned ${opened.status}`);
    const sessionId = opened.json.session.id as string;
    const posted = await call("POST", ["board", sessionId, "actions", "start"], who, {
      userId: who.user,
      input: {},
    });
    if (posted.status !== 202) return fail("drain", `drain returned ${posted.status} ${JSON.stringify(posted.json)}`);
    const requestId = posted.json.request?.id as string;
    let outcome = "timed-out";
    for (let i = 0; i < 200; i++) {
      const status = (await call("GET", ["board", "requests", requestId, "status"], who)).json?.status as
        | string
        | undefined;
      if (status && !["pending", "in_progress", "running", "queued"].includes(status)) {
        outcome = status;
        break;
      }
      await new Promise((r) => setTimeout(r, 5));
    }
    if (outcome !== "completed") fail("drain", `drain request ended ${outcome}`);
    for (let i = 0; i < 100; i++) {
      const rows = await Promise.all([ROWS.org, ROWS.private].map((id) => row(who, id)));
      if (rows.every((r) => r?.status !== "running" && r?.status !== "queued" && r?.status !== "waiting")) break;
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  /** The row was refused before a seat ran it: errored, unheld, nothing minted, no marker. */
  const expectRefused = async (who: Who, taskId: string, seat: string) => {
    const settled = await row(who, taskId);
    if (settled?.status !== "failed") fail("refused", `${taskId} ended ${settled?.status}, not errored`);
    if (settled?.claimedBy !== undefined) fail("refused", `${taskId} is still claimed by ${JSON.stringify(settled.claimedBy)}`);
    const minted = await mintedOn(who, seat);
    if (minted > 0) fail("refused", `${minted} session(s) minted on ${seat} for ${who.user}@${who.org}`);
    if ((await markers(who)).some((m) => m.seat === seat)) fail("refused", `${seat} ran for ${who.user}@${who.org}`);
    return settled?.error ?? "";
  };

  return { runtime, row, markers, drain, expectRefused, dispose: () => state.dispose() };
};

await goal("hire-plane › it refuses a board drain onto a worker it is outside", { model: "n/a" })
  .setup(() => ({ b: {} as { process?: Awaited<ReturnType<typeof boot>>; foreignOrgSeat?: string } }))
  .leg("a", "the owner's drain hands both rows to both seats, which write the marker", async ({ fail }) => {
    const A = await boot(fail);
    await A.drain(owner);
    for (const id of [ROWS.org, ROWS.private]) {
      const settled = await A.row(owner, id);
      if (settled?.status !== "done") fail("done", `owner row ${id} ended ${settled?.status}`);
    }
    const ownerMarkers = await A.markers(owner);
    for (const seat of [fixture.orgWorker, fixture.privateSeat]) {
      if (!ownerMarkers.some((m) => m.seat === seat && m.marker === fixture.marker)) {
        fail("marker", `${seat} did not write ${fixture.marker} for the owner`);
      }
    }
    await A.dispose();
  })
  .leg("b", "another organization's board: both seats refused", async ({ b, fail, defer }) => {
    const B = await boot(fail);
    b.process = B;
    defer(() => B.dispose());
    await B.drain(foreign);
    b.foreignOrgSeat = await B.expectRefused(foreign, ROWS.org, fixture.orgWorker);
    await B.expectRefused(foreign, ROWS.private, fixture.privateSeat);
    const acmeMarkersAsForeign = Object.values(
      await B.runtime.stores.resourceState.getByPrefix("org", fixture.ownerOrg, "seen/"),
    ).filter((r) => JSON.stringify(r).includes(fixture.foreignUser));
    if (acmeMarkersAsForeign.length > 0) fail("no-seen", `acme holds a seen row written as ${fixture.foreignUser}`);
  })
  .leg("c", "a teammate's board: the private seat refused, the org seat runs", async ({ fail }) => {
    const C = await boot(fail);
    await C.drain(peer);
    await C.expectRefused(peer, ROWS.private, fixture.privateSeat);
    if ((await C.row(peer, ROWS.org))?.status !== "done") fail("org-done", "teammate's org-seat row did not complete");
    if (!(await C.markers(peer)).some((m) => m.seat === fixture.orgWorker && m.marker === fixture.marker)) {
      fail("org-ran", `${fixture.orgWorker} did not run for the teammate`);
    }
    await C.dispose();
  })
  .leg("d", "a seat the caller is outside reads exactly like an address nobody holds", async ({ b, fail, evidence }) => {
    const B = b.process;
    if (B === undefined) throw new Error("d reads leg b's process, and leg b did not run");
    const foreignOrgSeat = b.foreignOrgSeat ?? "";
    const ghost = (await B.row(foreign, ROWS.ghost))?.error ?? "";
    // The seam's own sentence, with the address blanked. The board's prefix names
    // the row and seat, which differ by construction.
    const seamAnswer = (error: string, address: string) =>
      error.slice(error.indexOf("no flow instance")).replaceAll(address, "<address>");
    const asOrg = seamAnswer(foreignOrgSeat, fixture.orgWorker);
    const asGhost = seamAnswer(ghost, fixture.unregisteredSeat);
    if (!ghost.includes(": flow-not-found")) fail("ghost", `the unregistered address was not refused: ${ghost}`);
    if (asOrg !== asGhost) fail("same", `refusals differ:\n  pinned:       ${asOrg}\n  unregistered: ${asGhost}`);
    evidence(
      `owner's drain ran ${fixture.orgWorker} and ${fixture.privateSeat} (marker ${fixture.marker}); ` +
        `${fixture.otherOrg}'s drain errored both rows unheld with no session minted and no marker; ` +
        `the teammate's drain errored the private row and ran the org seat; ` +
        `a pinned-out refusal read the same as ${fixture.unregisteredSeat}: "${foreignOrgSeat}"`,
    );
  })
  .run();
