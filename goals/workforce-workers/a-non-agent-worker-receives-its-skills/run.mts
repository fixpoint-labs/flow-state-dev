/**
 * Goal check — a hired seat is handed the skills its files declared, on a kind
 * with no model in it.
 *
 * A workforce tree with an `org/skills/` folder, a team-level folder and a
 * worker's own is read by the real loader. Two seats of a non-agent kind are
 * hired from it and run an action to completion through the real HTTP router.
 * A block NESTED inside that action reads `ctx.flow.config.workerSkills`, and
 * what it saw is read back through `/state` after the stores are closed and the
 * host rebuilt.
 *
 * Real path, no mocking, no model. See goal.md for the contract.
 *
 * Built on the goal DSL: setup reads and hires the tree; legs a–e are goal.md's
 * (a)–(e), each under its own tags.
 *
 * Run: pnpm tsx goals/workforce-workers/a-non-agent-worker-receives-its-skills/run.mts
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFlowApiRouter, createFlowRegistry, type StoreRegistry } from "@flow-state-dev/engine";
import { createSQLiteStores } from "@flow-state-dev/store-sqlite/host";
import { workerFlow } from "@flow-state-dev/workforce";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { fixtureDir, installWorkers, loadFixture, readTree, waitForRequestStatus, silentLogger, stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import {
  TRIAGE_KIND,
  NO_CONTRACT_KIND,
  HAND_ROLLED_KIND,
  HAND_ROLLED_WORKER,
  controlFlows,
  controlTree,
  defineTriageFlow,
  twinFlows,
  twinTree
} from "./fixtures/flows";
import { errorText } from "@flow-state-dev/core/helpers";

type SeatFixture = {
  id: string;
  flow: string;
  description: string;
  desk: string;
  skills: string[];
};
type Fixture = {
  userId: string;
  note: string;
  seats: { support: SeatFixture; billing: SeatFixture };
  orgSkill: string;
  control: { dir: string; id: string; flow: string; description: string; desk: string };
};

stripIntentOverrides();

const fixture = loadFixture<Fixture>(import.meta.url);
const { support, billing } = fixture.seats;

const tree = (name: string): string => join(fixtureDir(import.meta.url), name);

function host(stores: StoreRegistry, flows: FlowInstance[]) {
  const registry = createFlowRegistry();
  registry.registerMany(flows);
  return createFlowApiRouter({ registry, stores, runtimeConfig: { logger: silentLogger } } as never);
}

type Router = ReturnType<typeof createFlowApiRouter>;

/** Open `sessionId` on `flow`, naming `worker`, as the session route does for a person. */
async function open(router: Router, flow: string, worker: string, sessionId: string): Promise<number> {
  const path = [flow, "sessions"];
  const res = await router.POST(
    new Request(`http://goal/api/flows/${path.join("/")}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: fixture.userId, sessionId, state: { workerId: worker } })
    }),
    { params: { path } }
  );
  return res.status;
}

async function act(router: Router, flow: string, sessionId: string): Promise<Response> {
  const path = [flow, sessionId, "actions", "run"];
  return router.POST(
    new Request(`http://goal/api/flows/${path.join("/")}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: fixture.userId, input: { note: fixture.note } })
    }),
    { params: { path } }
  );
}

/** What a seat's NESTED block actually ran on, through the public `/state` route. */
async function ranOn(router: Router, sessionId: string) {
  const path = ["sessions", sessionId, "state"];
  const res = await router.GET(new Request(`http://goal/api/flows/${path.join("/")}`), {
    params: { path }
  });
  const body = (await res.json()) as {
    clientData?: {
      session?: { skills?: string[] | null; desk?: string | null; hasSeatSkills?: boolean | null; runs?: number };
    };
  };
  return { status: res.status, ...(body.clientData?.session ?? {}) };
}

await goal("workforce-workers › a non-agent seat receives its skills", { model: "n/a" })
  .setup(async () => {
    const dir = mkdtempSync(join(tmpdir(), "fsd-non-agent-skills-"));
    const dbFile = join(dir, "goal.db");
    const sessions: Record<string, string> = { [support.id]: "s_support", [billing.id]: "s_billing" };
    // The kit's own reader: a file it can't load is refused here, as it stops an app's start.
    const { workers } = await readTree(tree("workforce"));
    const { copies: seats } = await installWorkers(tree("workforce"), { [TRIAGE_KIND]: workerFlow(defineTriageFlow) });
    /** What each seat's nested block saw, read back by leg b after the host is rebuilt. */
    const seen: Record<string, string[]> = {};
    return { dir, dbFile, sessions, workers, seats, seen };
  })
  .leg("a", "the workforce kit reads the tree and hires it, as an app's start does", ({ workers, seats, fail, evidence }) => {
    if (workers.length !== 2) fail("records", `the tree produced ${workers.length} record(s), wanted 2`);
    const triageCopies = seats.filter((copy) => copy.kind === TRIAGE_KIND);
    if (triageCopies.length !== 1 || triageCopies[0]!.id !== TRIAGE_KIND) {
      fail("one-copy", `${triageCopies.length} copies of "${TRIAGE_KIND}" registered, wanted one, at its kind`);
    }
    evidence(`the real loader read the tree, and one copy of "${TRIAGE_KIND}", a flow with no model in it, runs both workers`);
  })
  .leg("b", "each seat runs, and its nested block reads its own skills", async ({ dbFile, sessions, seats, seen, fail, evidence }) => {
    let stores: StoreRegistry = createSQLiteStores({ filename: dbFile }) as unknown as StoreRegistry;
    {
      const router = host(stores, seats);
      for (const id of [support.id, billing.id]) {
        const opened = await open(router, TRIAGE_KIND, id, sessions[id]!);
        if (opened !== 201) {
          fail("opened", `${id}: its session on "${TRIAGE_KIND}" was not created (${opened})`);
          continue;
        }
        const res = await act(router, TRIAGE_KIND, sessions[id]!);
        const body = (await res.json()) as { request?: { id: string } };

        // One failure per thing that actually went wrong. A rejected action has
        // no request to wait on, so polling anyway would spend five seconds
        // looking up an empty id and then report `request ended undefined` — a
        // second failure naming a state that never happened, beside the real
        // one. A check that invents a failure is worse than a check that misses
        // one: whoever reads the output is told two things broke when one did.
        if (res.status !== 202) {
          fail("accepted", `${id}: expected 202 from "${TRIAGE_KIND}", got ${res.status}`);
          continue;
        }
        const requestId = body.request?.id;
        if (requestId === undefined) {
          fail("accepted", `${id}: accepted with 202 but the response carried no request id`);
          continue;
        }

        const status = await waitForRequestStatus(stores, requestId);
        if (status !== "completed") fail("completed", `${id}: request ended ${String(status)}`);
      }
      evidence("both workers ran an action to completion through the real HTTP route, each in a session naming it, with no model call");
    }

    (stores as unknown as { close(): void }).close();
    stores = createSQLiteStores({ filename: dbFile }) as unknown as StoreRegistry;
    try {
      const router = host(stores, seats);

      // Graded from what the RUNNING BLOCK saw, never off the returned instance:
      // a bag read off `seat.config` is green for a value that never reached a
      // block. Nested rather than at the action root, because a root-only read
      // proves nothing about the context spread that carries it down.
      for (const seat of [support, billing]) {
        const ran = await ranOn(router, sessions[seat.id]!);
        if (ran.status !== 200) fail("state", `${seat.id}: /state returned ${ran.status}`);
        const names = ran.skills ?? [];
        seen[seat.id] = names;

        // Whole list, in level order — org, then team, then its own. Compared as
        // a sequence rather than a set, because the order is part of the promise
        // and a set check would pass for a bag assembled backwards.
        if (JSON.stringify(names) !== JSON.stringify(seat.skills)) {
          fail("skills", `${seat.id}: its nested block saw ${JSON.stringify(names)}, its folders declared ${JSON.stringify(seat.skills)}`);
        }
        if (ran.desk !== seat.desk) {
          fail("desk", `${seat.id}: its nested block saw desk ${String(ran.desk)}, wanted ${seat.desk}`);
        }
        if (ran.runs !== 1) fail("once", `${seat.id}: ran ${String(ran.runs)} times`);
      }
      evidence(
        "after closing the store and rebuilding the host, each worker's nested block shows the skills its own folders declared, in level order, read off the turn's worker"
      );
    } finally {
      (stores as unknown as { close(): void }).close();
    }
  })
  .leg("c", "control: a seat is not handed its sibling's folders", ({ seen, fail, evidence }) => {
    // The org skill is the one both must hold; everything else must differ.
    // Without this, one shared bag — always right for somebody — passes (b).
    const supportSeen = seen[support.id] ?? [];
    const billingSeen = seen[billing.id] ?? [];
    if (JSON.stringify(supportSeen) === JSON.stringify(billingSeen)) {
      fail("own-bag", "both seats saw the same skill list — one shared bag, not two seats' own");
    }
    for (const [mine, theirs, who] of [
      [supportSeen, billingSeen, support.id],
      [billingSeen, supportSeen, billing.id]
    ] as const) {
      const borrowed = theirs.filter((n) => n !== fixture.orgSkill && mine.includes(n));
      if (borrowed.length > 0) {
        fail("sibling", `${who}: holds its sibling's skills ${JSON.stringify(borrowed)}`);
      }
    }
    if (!supportSeen.includes(fixture.orgSkill) || !billingSeen.includes(fixture.orgSkill)) {
      fail("org-skill", `the org-level skill "${fixture.orgSkill}" did not reach both seats`);
    }
    evidence(`both seats hold the org folder's "${fixture.orgSkill}" and neither holds the other's team or own-folder skills`);
  })
  .leg("d", "control: a schema that can't take the bag registers nothing", async ({ fail, evidence }) => {
    let hired: FlowInstance[] | undefined;
    let refusal = "";
    try {
      hired = (await installWorkers(controlTree, controlFlows)).copies;
    } catch (error) {
      refusal = errorText(error);
    }
    if (hired !== undefined) {
      fail("refused", `the flow with no contract registered ${hired.length} cop(ies) instead of refusing`);
    } else {
      for (const name of [NO_CONTRACT_KIND, "workerSkills", "nothing was hired"]) {
        if (!refusal.includes(name)) fail("names", `the refusal does not name "${name}": ${refusal}`);
      }
    }
    evidence("a flow whose schema omits workerSkills refuses the whole installation at boot, naming the flow and the missing key, and nothing is hired");
  })
  .leg("e", "control: admission is structural, not nominal", async ({ dir, fail, evidence }) => {
    // (d) shows a refusal. On its own it is equally consistent with a check on
    // whether `workerConfigSchema()` was CALLED — there is none. So a
    // hand-written schema that never calls the helper, but takes everything a
    // worker is handed, must register and run exactly like a composed flow.
    let hired: FlowInstance[] | undefined;
    let refusal = "";
    try {
      hired = (await installWorkers(twinTree, twinFlows)).copies;
    } catch (error) {
      refusal = errorText(error);
    }
    if (hired === undefined) {
      fail("admitted", `a hand-written schema that takes the bag was refused: ${refusal}`);
    } else {
      const twinStores = createSQLiteStores({ filename: join(dir, "twin.db") }) as unknown as StoreRegistry;
      try {
        const router = host(twinStores, hired);
        const session = "s_handrolled";
        const opened = await open(router, HAND_ROLLED_KIND, HAND_ROLLED_WORKER.id, session);
        const res = opened === 201 ? await act(router, HAND_ROLLED_KIND, session) : undefined;
        const requestId = res?.status === 202 ? ((await res.json()) as { request?: { id: string } }).request?.id : undefined;
        const status = requestId === undefined ? undefined : await waitForRequestStatus(twinStores, requestId);
        const ran = await ranOn(router, session);
        if (status !== "completed") fail("ran", `the hand-rolled worker's turn ended ${String(status)} (session ${opened}, action ${res?.status})`);
        else if (ran.hasSeatSkills !== true) fail("carries-skills", "the hand-rolled worker's turn carried no workerSkills key");
        else if (ran.desk !== HAND_ROLLED_WORKER.declared.desk) fail("desk", `the hand-rolled worker's turn saw desk ${String(ran.desk)}`);
      } finally {
        (twinStores as unknown as { close(): void }).close();
      }
    }
    evidence(
      "a hand-written schema that never calls workerConfigSchema() but takes the bag registers, and its worker's turn carries workerSkills, so (d)'s refusal is about what the schema takes and not about which helper built it"
    );
  })
  .run();
