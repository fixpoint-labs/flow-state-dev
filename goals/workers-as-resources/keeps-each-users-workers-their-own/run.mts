/**
 * Goal check — in one org, each user's workers are theirs alone, every worker
 * runs on one shared copy of the flow it names with its own memory on
 * `agent`, and a hire reaches a second process without a restart.
 *
 * Real path, no mocking but a scripted model, out of CI: two hosts of one app,
 * each the real HTTP router over one on-disk SQLite file, driven through the
 * shipped clients the way an app drives them. See goal.md for the contract.
 *
 * Built on the goal DSL as one `.it` body: leg b reads what leg a made, so
 * each check is a tag (`a:roster`, `b:create`).
 *
 * Run: pnpm tsx goals/workers-as-resources/keeps-each-users-workers-their-own/run.mts
 * Controls: GOAL_CONTROL=org-scoped-workers must FAIL leg b on "b:reads-worker";
 * GOAL_CONTROL=no-create-check must FAIL leg b on "b:create".
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient, type ClientFetch } from "@flow-state-dev/client";
import { createFlowApiRouter, createFlowRegistry, type StoreRegistry } from "@flow-state-dev/engine";
import { type FlowRegistry } from "@flow-state-dev/engine/host";
import { createSQLiteStores } from "@flow-state-dev/store-sqlite/host";
import { createWorkforceClient, ROSTER_FLOW } from "@flow-state-dev/workforce/browser";
import {
  fixtureDir,
  loadFixture,
  silentLogger,
  stripIntentOverrides,
  type ModulePatch,
} from "../../lib/index.mts";
import { appFlows, markerEchoModel, RESEARCH, verified } from "./fixtures/app";
import { goal } from "../../lib/goal.mts";

type Fixture = {
  org: string;
  alice: string;
  bob: string;
  standard: { onAgent: string; onResearch: string };
  markers: { onAgent: string; onResearch: string; skill: string };
  fork: { id: string };
  hire: { id: string; instructions: string; marker: string };
};

stripIntentOverrides();

const fixture = loadFixture<Fixture>(import.meta.url);
/**
 * Each control weakens one thing in workforce's own source, in a child
 * process the control re-runs this goal in: the app is the kit's, so the
 * weakening is in what the kit installs, never in a copy of it.
 */
const CONTROLS: Record<string, ModulePatch[]> = {
  // The user's workers kept at org scope.
  "org-scoped-workers": [{ module: "packages/workforce/src/workers/worker-row.ts", from: String.raw`scope: "user",`, to: `scope: "org",` }],
  // The worker flows' create check passes every create.
  "no-create-check": [
    {
      module: "packages/workforce/src/workers/installation.ts",
      from: String.raw`const workerId = input\.state\[WORKER_ID_STATE_KEY\];`,
      to: "const workerId = input.state[WORKER_ID_STATE_KEY]; return { ok: true };",
    },
  ],
};
// The app's folder: the kit reads it, and refuses on a file it can't load, as an app's start does.
const directory = join(fixtureDir(import.meta.url), "workforce");
const MARKERS = [fixture.markers.onAgent, fixture.markers.onResearch, fixture.markers.skill, fixture.hire.marker];

/** One process of the app over the SQLite file. */
async function host(dbFile: string) {
  const stores = createSQLiteStores({ filename: dbFile }) as unknown as StoreRegistry;
  const registry: FlowRegistry = createFlowRegistry();
  for (const flow of await appFlows(directory)) registry.register(flow);
  const router = createFlowApiRouter({
    registry,
    stores,
    resolvePrincipal: verified.resolvePrincipal,
    modelResolver: markerEchoModel(MARKERS),
    logger: silentLogger,
    staleSweepIntervalMs: 0,
  } as never) as unknown as Record<string, (request: Request, context: unknown) => Promise<Response>>;

  /** A fetch that hands each request to this host's router as `user`. */
  const fetcher =
    (user: string): ClientFetch =>
    async (input, init) => {
      const url = new URL(String(input), "http://goal.local");
      const headers = new Headers(init?.headers);
      headers.set("x-verified-user", user);
      headers.set("x-verified-org", fixture.org);
      const path = url.pathname.replace(/^\/api\/flows\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
      const method = (init?.method ?? "GET").toUpperCase();
      return router[method]!(new Request(url, { ...init, headers }), { params: { path } });
    };

  /** What one user reaches through this host: the shipped clients, nothing else. */
  const as = (user: string) => {
    const transport = { fetcher: fetcher(user) };
    // One client per user.
    const fsd = createClient({ userId: user, ...transport });
    const sessions = fsd.sessions;
    const workforce = createWorkforceClient(fsd);
    /** One action, followed to its end: its status, its output and its error. */
    const act = async (flowKind: string, sessionId: string, action: string, input: unknown) => {
      const actions = fsd.flow(flowKind);
      const started = await actions.send(action, input, { sessionId });
      const until = Date.now() + 15_000;
      let status = (await actions.request(started.id).status()).status;
      while (status === "in_progress") {
        if (Date.now() > until) throw new Error(`${action} on ${sessionId} never settled`);
        await new Promise((resolve) => setTimeout(resolve, 10));
        status = (await actions.request(started.id).status()).status;
      }
      const listed = await sessions.requests(sessionId, { includeResultOutput: true, limit: 100 });
      const found = listed.find((request) => request.id === started.id);
      return { status, output: JSON.stringify(found?.result?.output ?? null), error: found?.result?.error?.message ?? null };
    };
    return { sessions, workforce, act, flow: (flowKind: string) => fsd.flow(flowKind) };
  };
  return { registry, as, close: () => (stores as unknown as { close(): void }).close() };
}

/** Whether `attempt` was refused: it threw, or its run ended other than completed. */
async function refused(attempt: () => Promise<{ status: string } | unknown>): Promise<boolean> {
  try {
    const result = await attempt();
    return result !== null && typeof result === "object" && "status" in result && (result as { status: string }).status !== "completed";
  } catch {
    return true;
  }
}

await goal("workers-as-resources › it keeps each user's workers their own", { model: "n/a" })
  // The users' workers at org scope: Bob's create naming Alice's worker goes through with it.
  .control("org-scoped-workers", { patches: CONTROLS["org-scoped-workers"]!, mustFail: ["b:reads-worker"], alsoRed: ["b:create"] })
  // No create check: the session on a flow the worker doesn't run on goes through with it.
  .control("no-create-check", { patches: CONTROLS["no-create-check"]!, mustFail: ["b:create"], alsoRed: ["b:other-flow"] })
  .it("each user's workers are theirs alone, on one shared copy of each flow, and a hire reaches a second process", async ({ fail, evidence, defer }) => {
  const { markers, standard, fork, hire } = fixture;
  const dbFile = join(mkdtempSync(join(tmpdir(), "fsd-workers-as-resources-")), "goal.db");

  const first = await host(dbFile);
  // The second process is up before anything is hired.
  const second = await host(dbFile);
  defer(() => {
    first.close();
    second.close();
  });
  const registered = (h: Awaited<ReturnType<typeof host>>) => h.registry.list().map((flow) => flow.id).sort();
  const before = { first: registered(first), second: registered(second) };

  // ---- leg a: Alice forks, hires and talks --------------------------------
  const alice = first.as(fixture.alice);
  await alice.workforce.roster(); // her roster session
  const [rosterSession] = await alice.sessions.list({ flowKind: ROSTER_FLOW, userId: fixture.alice });
  if (rosterSession === undefined) return fail("a:roster", "Alice has no roster session");
  const forked = await alice.act(ROSTER_FLOW, rosterSession.id, "fork", { from: standard.onAgent, id: fork.id });
  if (forked.status !== "completed") fail("a:fork", `fork ended ${forked.status}: ${forked.error}`);
  const hired = await alice.act(ROSTER_FLOW, rosterSession.id, "hire", {
    id: hire.id,
    flow: "agent",
    instructions: hire.instructions,
  });
  if (hired.status !== "completed") fail("a:hire", `hire ended ${hired.status}: ${hired.error}`);

  const roster = (await alice.workforce.roster()).map((entry) => `${entry.id}@${entry.flow}`).sort();
  for (const expected of [`${fork.id}@agent`, `${hire.id}@agent`, `${standard.onAgent}@agent`, `${standard.onResearch}@${RESEARCH}`]) {
    if (!roster.includes(expected)) fail("a:roster", `Alice's roster lacks ${expected}: ${roster.join(", ")}`);
  }

  // Each worker answers as its own configuration. The hire is reached through
  // the second process, which was never restarted.
  const talks: Array<{ worker: string; via: Awaited<ReturnType<typeof host>>; own: string[]; leg: string }> = [
    { worker: standard.onAgent, via: first, own: [markers.onAgent, markers.skill], leg: "a:standard" },
    { worker: fork.id, via: first, own: [markers.onAgent, markers.skill], leg: "a:fork-answers" },
    { worker: hire.id, via: second, own: [hire.marker], leg: "a:second-host" },
    { worker: standard.onResearch, via: first, own: [markers.onResearch], leg: "a:research" },
  ];
  const sessionOf = new Map<string, { id: string; flowKind: string }>();
  for (const talk of talks) {
    const client = talk.via.as(fixture.alice);
    let session: { id: string; flowKind: string };
    try {
      session = await client.workforce.ensureWorkerSession({ worker: talk.worker });
    } catch (error) {
      fail(talk.leg, `ensureWorkerSession(${talk.worker}) refused: ${(error as Error).message}`);
      continue;
    }
    sessionOf.set(talk.worker, session);
    const again = await client.workforce.ensureWorkerSession({ worker: talk.worker });
    if (again.id !== session.id) fail(talk.leg, `a second ensureWorkerSession(${talk.worker}) opened another session`);
    // Every worker is asked for the skill only the standard worker and its fork hold.
    const turn = await client.act(session.flowKind, session.id, "respond", { message: "/refund-policy Who are you?" });
    if (turn.status !== "completed") {
      fail(talk.leg, `${talk.worker}'s turn ended ${turn.status}: ${turn.error}`);
      continue;
    }
    for (const marker of talk.own) {
      if (!turn.output.includes(marker)) fail(talk.leg, `${talk.worker} answered without its own ${marker}: ${turn.output}`);
    }
    for (const marker of MARKERS.filter((m) => !talk.own.includes(m))) {
      if (!turn.output.includes(marker)) continue;
      // A skill seen by a worker that doesn't hold it came from another
      // worker's drawer: the standard worker and the fork both run first.
      const leg = marker === markers.skill ? "a:own-memory" : talk.leg;
      fail(leg, `${talk.worker} answered with another worker's ${marker}: ${turn.output}`);
    }
  }
  for (const [name, h] of [["first", first], ["second", second]] as const) {
    const after = registered(h);
    if (JSON.stringify(after) !== JSON.stringify(before[name])) {
      fail("a:one-copy", `the ${name} process's registry changed: ${before[name].join(", ")} → ${after.join(", ")}`);
    }
    const perWorker = after.filter((id) => [fork.id, hire.id, standard.onAgent, standard.onResearch].includes(id));
    if (perWorker.length > 0) fail("a:one-copy", `the ${name} process registered a copy per worker: ${perWorker.join(", ")}`);
  }
  evidence(
    `a: Alice forked ${fork.id} and hired ${hire.id}; ${talks.length} workers answered as their own configuration on one copy per flow (${before.first.join(", ")}), ${hire.id} through the second process with no restart, and ${hire.id} read no other worker's skills`,
  );

  // ---- leg b: Bob reaches for Alice's workers ------------------------------
  const bob = first.as(fixture.bob);
  const bobsRoster = (await bob.workforce.roster()).map((entry) => entry.id);
  const leaked = bobsRoster.filter((id) => id === fork.id || id === hire.id);
  if (leaked.length > 0) fail("b:reads-worker", `Bob reads Alice's worker(s) ${leaked.join(", ")} on his roster`);
  const hireSession = sessionOf.get(hire.id);
  try {
    const found = await bob.workforce.findWorkerSession({ worker: hire.id });
    if (found !== undefined) fail("b:find", `Bob found ${found.id}, a session with Alice's ${hire.id}`);
  } catch {
    // Refused outright: nothing found.
  }
  if (hireSession !== undefined) {
    if (!(await refused(() => bob.sessions.get(hireSession.id)))) {
      fail("b:open", `Bob opened Alice's session ${hireSession.id}`);
    }
    if (!(await refused(() => bob.act("agent", hireSession.id, "respond", { message: "hello" })))) {
      fail("b:run", `Bob ran a turn in Alice's session ${hireSession.id}`);
    }
  }
  if (!(await refused(() => bob.flow("agent").createSession({ state: { workerId: hire.id } })))) {
    fail("b:create", `Bob's create naming Alice's ${hire.id} wrote a session`);
  }
  if (!(await refused(() => alice.flow("agent").createSession()))) {
    fail("b:no-worker", "a session was created on agent with no worker");
  }
  if (!(await refused(() => alice.flow(RESEARCH).createSession({ state: { workerId: hire.id } })))) {
    fail("b:other-flow", `Alice's ${hire.id}, which runs on agent, got a session on ${RESEARCH}`);
  }
  const deskSession = sessionOf.get(standard.onAgent);
  if (deskSession !== undefined) {
    if (!(await refused(() => alice.act("agent", deskSession.id, "respond", { message: "hello", workerId: hire.id })))) {
      fail("b:names-worker", `a turn on agent whose message named ${hire.id} ran`);
    }
  }
  const researchSession = sessionOf.get(standard.onResearch);
  if (researchSession !== undefined) {
    if (!(await refused(() => alice.act(RESEARCH, researchSession.id, "respond", { message: "hello", workerId: hire.id })))) {
      fail("b:names-worker", `a turn on ${RESEARCH} whose message named ${hire.id} ran`);
    }
    if (!(await refused(() => alice.act(RESEARCH, researchSession.id, "reassign", { to: hire.id })))) {
      fail("b:reassign", `a turn moved a ${RESEARCH} session to ${hire.id}`);
    }
    const after = await alice.act(RESEARCH, researchSession.id, "respond", { message: "Who are you now?" });
    if (!after.output.includes(markers.onResearch) || after.output.includes(hire.marker)) {
      fail("b:reassign", `after the refused move, the session answered as: ${after.output}`);
    }
  }
  evidence(
    "b: Bob's roster lists none of Alice's workers, and his find, open, run and create naming her worker are refused; a session with no worker, a turn naming a worker, a turn moving a session to another worker, and a session on a flow the worker doesn't run on are refused",
  );
  })
  .run();
