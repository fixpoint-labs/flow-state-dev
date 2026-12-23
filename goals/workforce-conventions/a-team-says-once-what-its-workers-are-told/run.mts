/**
 * Goal check — a team says once what all its seats are told, and only its own.
 *
 * A workforce tree with two teams, one carrying a `TEAM.md` and one not, read
 * by the real loader. Three seats of a non-agent kind are hired from it and run
 * an action to completion through the real HTTP router. A block NESTED inside
 * that action reads `ctx.flow.config.teamInstructions` and
 * `ctx.flow.config.instructions`, and what it saw is read back through `/state`
 * after the stores are closed and the host rebuilt.
 *
 * Real path, no mocking, no model. See goal.md for the contract.
 *
 * Run: pnpm tsx goals/workforce-conventions/a-team-says-once-what-its-workers-are-told/run.mts
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFlowApiRouter, createFlowRegistry, type StoreRegistry } from "@flow-state-dev/engine";
import { createSQLiteStores } from "@flow-state-dev/store-sqlite/host";
import type { FlowInstance } from "@flow-state-dev/core/types";
import {
  fixtureDir,
  installWorkers,
  readTree,
  loadFixture,
  waitForRequestStatus,
  silentLogger,
  stripIntentOverrides
} from "../../lib/index.mts";
import { workerFlow } from "@flow-state-dev/workforce";
import { goal } from "../../lib/goal.mts";
import { TRIAGE_KIND, defineTriageFlow } from "./fixtures/flows";

type SeatFixture = { id: string; desk: string; own: string };
type Side = { team: string; seats: SeatFixture[] };
type Fixture = {
  userId: string;
  note: string;
  teamLayer: string;
  teamDescription: string;
  withLayer: Side;
  withoutLayer: Side;
};

stripIntentOverrides();

const fixture = loadFixture<Fixture>(import.meta.url);
const allSeats = [...fixture.withLayer.seats, ...fixture.withoutLayer.seats];

const tree = (name: string): string => join(fixtureDir(import.meta.url), name);

function host(stores: StoreRegistry, flows: FlowInstance[]) {
  const registry = createFlowRegistry();
  registry.registerMany(flows);
  return createFlowApiRouter({ registry, stores, runtimeConfig: { logger: silentLogger } } as never);
}

type Router = ReturnType<typeof createFlowApiRouter>;

/** Open `sessionId` on the one copy, naming `worker`, as the session route does for a person. */
async function open(router: Router, worker: string, sessionId: string): Promise<number> {
  const path = [TRIAGE_KIND, "sessions"];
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

async function act(router: Router, worker: string, sessionId: string): Promise<Response> {
  const opened = await open(router, worker, sessionId);
  if (opened !== 201) return new Response(`the session naming "${worker}" was not created (${opened})`, { status: opened });
  const path = [TRIAGE_KIND, sessionId, "actions", "run"];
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
      session?: {
        team?: string | null;
        teamKeyPresent?: boolean | null;
        own?: string | null;
        desk?: string | null;
        runs?: number;
      };
    };
  };
  return { status: res.status, ...(body.clientData?.session ?? {}) };
}

const sessionOf = (id: string): string => `s_${id.replace(".", "_")}`;

/** What leg a hired, which the later legs run. */
const memo: { seats?: FlowInstance[] } = {};

await goal("workforce-conventions › a team says once what its workers are told", { model: "n/a" })
  .setup(({ defer }) => {
    const dir = mkdtempSync(join(tmpdir(), "fsd-team-instructions-"));
    const dbFile = join(dir, "goal.db");
    // The store the legs read: leg b closes it and opens it afresh, so c and d read a rebuilt host.
    const stores = { now: createSQLiteStores({ filename: dbFile }) as unknown as StoreRegistry };
    defer(() => (stores.now as unknown as { close(): void }).close());
    return { dbFile, stores, rebuilt: {} as { router?: ReturnType<typeof host> } };
  })
  .leg("a", "the real loader reads a tree of two teams, one with a TEAM.md, and the real factory hires it", async ({ fail, evidence }) => {
    // The kit's own reader: a file it can't load is refused here, as it stops an app's start.
    const { workers, teams } = await readTree(tree("workforce"));
    if (workers.length !== allSeats.length) {
      fail("records", `the tree produced ${workers.length} record(s), wanted ${allSeats.length}`);
    }

    // The team with a file produces a record; the one without produces none —
    // absent from the list, not present-and-empty.
    if (JSON.stringify(teams.map((team) => team.id)) !== JSON.stringify([fixture.withLayer.team])) {
      fail(
        "teams",
        `teams came back as ${JSON.stringify(teams.map((t) => t.id))}, wanted only "${fixture.withLayer.team}"`
      );
    }
    // The description is read rather than validated and dropped. Nothing else
    // consumes it yet, so if it is not asserted here it is not asserted anywhere.
    if (teams[0]?.description !== fixture.teamDescription) {
      fail(
        "description",
        `the team's description came back as ${JSON.stringify(teams[0]?.description)}, wanted ${JSON.stringify(fixture.teamDescription)}`
      );
    }

    const { copies: seats } = await installWorkers(tree("workforce"), { [TRIAGE_KIND]: workerFlow((installation) => defineTriageFlow(installation)) });
    memo.seats = seats;
    if (seats.filter((copy) => copy.kind === TRIAGE_KIND).length !== 1) {
      fail("one-copy", `registered ${seats.filter((copy) => copy.kind === TRIAGE_KIND).length} copies of "${TRIAGE_KIND}", wanted one`);
    }
    evidence(
      "the real loader read a tree of two teams — one with a TEAM.md, one without — and one copy of a flow with no model in it runs all three workers"
    );
  })
  .leg("b", "each seat runs, and after the host is rebuilt its nested block read both layers, apart", async ({ dbFile, stores, rebuilt, fail, evidence }) => {
    const seats = memo.seats ?? [];
    {
      const router = host(stores.now, seats);
      for (const seat of allSeats) {
        const res = await act(router, seat.id, sessionOf(seat.id));
        const body = (await res.json()) as { request?: { id: string } };

        // One failure per thing that actually went wrong. A rejected action has
        // no request to wait on, so polling anyway would report a second,
        // invented failure beside the real one.
        if (res.status !== 202) {
          fail("accepted", `${seat.id}: expected 202 from "${TRIAGE_KIND}", got ${res.status}: ${await res.clone().text()}`);
          continue;
        }
        const requestId = body.request?.id;
        if (requestId === undefined) {
          fail("request-id", `${seat.id}: accepted with 202 but the response carried no request id`);
          continue;
        }

        const status = await waitForRequestStatus(stores.now, requestId);
        if (status !== "completed") fail("completed", `${seat.id}: request ended ${String(status)}`);
      }
      evidence("all three seats ran an action to completion through the real HTTP route, with no model call");
    }

    (stores.now as unknown as { close(): void }).close();
    stores.now = createSQLiteStores({ filename: dbFile }) as unknown as StoreRegistry;
    const router = (rebuilt.router = host(stores.now, seats));

    // Graded from what the RUNNING BLOCK saw, never off the returned instance:
    // a bag read off `seat.config` is green for a value that never reached a
    // block. Nested rather than at the action root, because a root-only read
    // proves nothing about the context spread that carries it down.
    for (const seat of fixture.withLayer.seats) {
      const ran = await ranOn(router, sessionOf(seat.id));
      if (ran.status !== 200) fail("state", `${seat.id}: /state returned ${ran.status}`);

      // Two values, both present, neither merged. Compared to the file's exact
      // bytes, so a layer that arrived trimmed, reflowed or concatenated fails.
      if (ran.team !== fixture.teamLayer) {
        fail(
          "team",
          `${seat.id}: its nested block saw team instructions ${JSON.stringify(ran.team)}, its team's TEAM.md wrote ${JSON.stringify(fixture.teamLayer)}`
        );
      }
      if (ran.own !== seat.own) {
        fail(
          "own",
          `${seat.id}: its nested block saw its own instructions ${JSON.stringify(ran.own)}, its WORKER.md wrote ${JSON.stringify(seat.own)}`
        );
      }
      // Merged-into-one is the failure a two-field check would otherwise miss
      // if both fields happened to carry the same joined string.
      if (ran.own !== null && ran.team !== null && ran.own === ran.team) {
        fail("two-layers", `${seat.id}: both settings carried the same value — one merged layer, not two`);
      }
      if (ran.desk !== seat.desk) {
        fail("desk", `${seat.id}: its nested block saw desk ${String(ran.desk)}, wanted ${seat.desk}`);
      }
      if (ran.runs !== 1) fail("runs", `${seat.id}: ran ${String(ran.runs)} times`);
    }
    evidence(
      "after closing the store and rebuilding the host, both seats on the team with a TEAM.md show their team's instructions AND their own, as two separate values read off the turn's worker inside a nested block"
    );
  })
  .leg("c", "the sibling team's seat carries no team layer, absent rather than empty, and its own instructions unchanged", async ({ rebuilt, fail, evidence }) => {
    const router = rebuilt.router!;
    // One shared bag is always right for somebody, so the sibling's value is
    // asserted ABSENT as well as the others' present. Absence is checked on the
    // KEY, not on the value: a `teamInstructions: ""` would read back as a
    // falsy value and slip past a truthiness check, and empty-not-absent is
    // precisely what this feature promises never to do.
    for (const seat of fixture.withoutLayer.seats) {
      const ran = await ranOn(router, sessionOf(seat.id));
      if (ran.status !== 200) fail("state", `${seat.id}: /state returned ${ran.status}`);

      if (ran.teamKeyPresent !== false) {
        fail(
          "key-absent",
          `${seat.id}: its team wrote no TEAM.md, but the key was present in its bag (saw ${JSON.stringify(ran.team)})`
        );
      }
      if (ran.team !== null) {
        fail(
          "no-team",
          `${seat.id}: holds team instructions ${JSON.stringify(ran.team)} from a team that wrote none`
        );
      }
      // Its own instructions are untouched — the off-state adds no layer and
      // takes nothing away.
      if (ran.own !== seat.own) {
        fail(
          "own",
          `${seat.id}: its nested block saw its own instructions ${JSON.stringify(ran.own)}, its WORKER.md wrote ${JSON.stringify(seat.own)}`
        );
      }
    }
    evidence(
      "the seat on the team with no TEAM.md carries no teamInstructions key at all — absent, not empty — and its own instructions are unchanged"
    );
  })
  .leg("d", "the key is present for the seats whose team wrote one", async ({ rebuilt, fail, evidence }) => {
    const router = rebuilt.router!;
    // (c) on its own is equally consistent with the key never being imposed for
    // anybody, which would pass every absence check in this file. So the
    // positive half of the same property is asserted explicitly.
    for (const seat of fixture.withLayer.seats) {
      const ran = await ranOn(router, sessionOf(seat.id));
      if (ran.teamKeyPresent !== true) {
        fail(
          "key-present",
          `${seat.id}: its team wrote a TEAM.md, but the key was absent from its bag`
        );
      }
    }
    evidence(
      "and the same key IS present for the seats whose team wrote one, so the absence above is about that team and not about a key nobody ever receives"
    );
  })
  .run();
