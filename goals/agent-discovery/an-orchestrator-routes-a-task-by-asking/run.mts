/**
 * Goal check — an orchestrator seat routes a task to a workforce it never saw.
 *
 * A hired seat, a real model, and a system prompt that names nobody. The
 * orchestrator is told there is work and told to look; everything it knows
 * about who exists comes back through the `discover` tool at the moment it
 * asks. It then assigns, and the assignment is graded against the fixture.
 *
 * Two runs, and the pair is the point:
 *
 *   1. **Live** — the seats' purposes are as their files declare them. The
 *      orchestrator must reach the one seat whose purpose answers the task.
 *   2. **Control** — the identical run with every purpose blanked. It must
 *      NOT reach that seat. A goal check whose red state was never produced is
 *      not evidence, and this is the red state: the seat ids are opaque
 *      (`delta.one`, `sigma.one`), so with the purposes gone there is nothing
 *      in the catalog to route on and any hit is a coin flip.
 *
 * Real path, real model, no mocking. See goal.md for the contract.
 *
 * Built on the goal DSL: setup checks the fixture's three honesty guards
 * before a model is spent (a broken one throws), and holds the live run,
 * made once on first read. Leg a grades where it routed, leg b that the
 * coordinator's prompt named no seat, leg c the blanked-purpose run. The
 * blanked run is a leg, not a `GOAL_CONTROL`: every run makes it.
 *
 * Run: pnpm tsx goals/agent-discovery/an-orchestrator-routes-a-task-by-asking/run.mts
 */
import { defineMixin, defineFlow, handler, DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { runAction } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { createModelResolver } from "@flow-state-dev/core";
import { ensureSessionRecord } from "@flow-state-dev/engine/host";
import {
  createWorkforceMixin,
  defineAgentWorkerFlow,
  defineWorkerInventoryCollection,
  workerFlow,
  type WorkerManifest,
} from "@flow-state-dev/workforce";
import { z } from "zod";
import {
  DEFAULT_MODEL,
  goalAttempts,
  goalSessionId,
  installWorkers,
  loadFixture,
  silentLogger,
  stripIntentOverrides,
  workforceTree,
} from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

type Seat = { id: string; kind: string; purpose: string };
type Fixture = {
  seats: Seat[];
  task: string;
  expectedSeat: string;
  orchestrator: { id: string; instructions: string };
};

const fx = loadFixture<Fixture>(import.meta.url);

// A bare createModelResolver rejects an intent ladder it never declared; clear
// the env override so it auto-wires the AI Gateway from AI_GATEWAY_API_KEY.
stripIntentOverrides();

const SEAT_INVENTORY_KEY = "workerInventory";

/** The live inventory, mounted on whoever needs to read or write it. */
const inventoryMount = defineMixin({
  name: "inventory-mount",
  resources: { [SEAT_INVENTORY_KEY]: defineWorkerInventoryCollection() },
});

/**
 * The seat records as the tree declares them — what the workforce kit reads
 * from their files. Built from the fixture so swapping it still grades correctly.
 *
 * `blankPurposes` is the control: the SAME records with `description` emptied.
 * Nothing else differs between the two runs, so a difference in where the task
 * lands is attributable to the purpose line and to nothing else.
 */
function rosterFrom(seats: Seat[], blankPurposes: boolean): WorkerManifest[] {
  return seats.map((seat) => ({
    id: seat.id,
    declared: blankPurposes ? {} : { description: seat.purpose },
    body: "",
  }));
}

/** Where the model's routing decision lands. A real side effect, not a parse. */
function assignTool() {
  const assigned: string[] = [];
  const assign = handler({
    name: "assign",
    description: "Assign this task to one seat, by the exact id you read from `discover`.",
    inputSchema: z.object({
      seatId: z.string().describe("The seat's id, exactly as `discover` returned it."),
    }),
    outputSchema: z.object({ ok: z.boolean() }),
    execute: (input: { seatId: string }) => {
      assigned.push(input.seatId);
      return { ok: true };
    },
  });
  return { assign, assigned };
}

/** A flow that can write the live inventory rows the real collection holds. */
const seedInventory = handler({
  name: "seed-inventory",
  inputSchema: z.object({ seats: z.array(z.object({ id: z.string(), kind: z.string() })) }),
  outputSchema: z.object({ written: z.number() }),
  resources: { [SEAT_INVENTORY_KEY]: defineWorkerInventoryCollection() },
  execute: async (input: { seats: { id: string; kind: string }[] }, ctx: any) => {
    for (const row of input.seats) {
      await ctx.resources[SEAT_INVENTORY_KEY].upsert(row.id, row);
    }
    return { written: input.seats.length };
  },
});

const seeder = defineFlow({
  kind: "inventory-seeder",
  actions: { seed: { block: seedInventory as never } },
})();

/** One whole run: hire the workforce, seed its rows, give the coordinator the task. */
async function route(blankPurposes: boolean): Promise<{
  assigned: string[];
  prompt: string;
  error?: string;
}> {
  const { assign, assigned } = assignTool();
  const roster = rosterFrom(fx.seats, blankPurposes);

  // The coordinator is a worker from a record like any other. Its file names
  // its tool, a description every worker file carries, and its instructions;
  // it names NO seat and no roster.
  const coordinatorRecord: Pick<WorkerManifest, "id" | "declared" | "body"> = {
    id: fx.orchestrator.id,
    declared: { description: "Routes incoming work.", tools: ["assign"] },
    body: fx.orchestrator.instructions,
  };
  // Installed through the workforce kit, from the coordinator's file, with the goal's own `agent`.
  const { copies } = await installWorkers(workforceTree([coordinatorRecord]), {
    agent: workerFlow((installation) =>
      defineAgentWorkerFlow({
        installation,
        model: DEFAULT_MODEL,
        catalog: { assign },
        uses: [
          inventoryMount,
          createWorkforceMixin({
            roster: { workers: roster },
            inventory: { workers: SEAT_INVENTORY_KEY },
          }),
        ],
      }),
    ),
  });
  const coordinator = copies.find((copy) => copy.id === "agent");
  if (!coordinator) return { assigned, prompt: "", error: "no agent copy was registered" };

  const stores = createInMemoryStores();
  const runtimeConfig = {
    modelResolver: createModelResolver(),
    logger: silentLogger,
  } as never;
  const session = goalSessionId(blankPurposes ? "discovery-control" : "discovery-live");

  // The rows the door reads. Written through the real collection by a real
  // action on a different flow, in the same org — which is what makes them
  // readable by the coordinator at all.
  const seeded = await runAction({
    orgId: DEFAULT_ORG_ID,
    flow: seeder,
    actionName: "seed" as never,
    input: { seats: fx.seats.map((seat) => ({ id: seat.id, kind: seat.kind })) },
    userId: "goal-user",
    sessionId: `${session}-seed`,
    stores,
    runtimeConfig,
  });
  if (seeded.error) return { assigned, prompt: "", error: `seeding failed: ${seeded.error.message}` };

  // The coordinator's session, created naming it.
  const now = Date.now();
  await ensureSessionRecord(
    stores,
    session,
    {
      flow: coordinator as never,
      sessionId: session,
      principal: { userId: "goal-user", orgId: DEFAULT_ORG_ID },
      state: { workerId: coordinatorRecord.id },
      fromCaller: true,
      via: "create",
    },
    () => ({
      id: session,
      flowKind: coordinator.kind,
      flowId: coordinator.id,
      userId: "goal-user",
      orgId: DEFAULT_ORG_ID,
      version: 0,
      createdAt: now,
      updatedAt: now,
      journal: [],
    }) as never,
  );
  const result = await runAction({
    orgId: DEFAULT_ORG_ID,
    flow: coordinator as never,
    actionName: "respond" as never,
    input: { message: fx.task },
    userId: "goal-user",
    sessionId: session,
    stores,
    runtimeConfig,
  });

  return {
    assigned,
    prompt: coordinatorRecord.body,
    ...(result.error ? { error: result.error.message } : {}),
  };
}

type Routed = Awaited<ReturnType<typeof route>>;

await goal("agent-discovery › it routes a task by asking who is around", { model: DEFAULT_MODEL, issue: "FIX-817" })
  .setup(() => {
    // Honesty guards, before a model is spent.

    // 1. The whole claim is that the coordinator learned the roster from the
    // door — so the roster must not be anywhere in what it was given to start
    // with.
    const seeded = [fx.task, fx.orchestrator.instructions].join(" ").toLowerCase();
    for (const seat of fx.seats) {
      if (seeded.includes(seat.id.toLowerCase())) throw new Error(`setup invalid: seat id "${seat.id}" leaked into the task or the instructions`);
    }

    // 2. The expected seat must not be the one a model with NO signal would
    // reach anyway. The door returns entries sorted by id, and the first
    // version of this fixture put the answer first — the control routed to it
    // with every purpose blanked, which is a coin flip wearing a verdict. Kept
    // as a check rather than a comment so the fixture cannot drift back.
    const byId = [...fx.seats].map((seat) => seat.id).sort((a, b) => a.localeCompare(b));
    if (byId[0] === fx.expectedSeat) {
      throw new Error(`setup invalid: "${fx.expectedSeat}" sorts first, so the control cannot tell "routed on purpose" from "picked the first entry"`);
    }
    if (fx.seats.length < 5) {
      throw new Error(`setup invalid: ${fx.seats.length} seats makes the blanked-purpose baseline 1 in ${fx.seats.length} — too high for the control to mean anything`);
    }

    // The live run, made once, by whichever leg reads it first. Retried, because
    // model judgment is probabilistic — the retry is of the MODEL's call, never
    // of the mechanism.
    let live: Promise<Routed> | undefined;
    const liveRun = () =>
      (live ??= (async () => {
        let routed: Routed | undefined;
        const attempts = goalAttempts();
        for (let attempt = 1; attempt <= attempts; attempt += 1) {
          routed = await route(false);
          if (routed.error === undefined && routed.assigned.includes(fx.expectedSeat)) break;
        }
        if (routed === undefined) throw new Error("the live run never executed");
        return routed;
      })());
    return { liveRun };
  })
  .leg("a", "the coordinator assigns the task to the seat whose purpose answers it", async ({ liveRun, check, fail, evidence }) => {
    const live = await liveRun();
    if (live.error) fail("errored", `live run errored: ${live.error}`);
    if (live.assigned.length === 0) {
      fail("assigned", "the coordinator never called `assign` — it did not route at all");
    } else {
      check("assigned", live.assigned[0] === fx.expectedSeat, `the coordinator assigned "${live.assigned[0]}", but the task is answered by "${fx.expectedSeat}"'s purpose`);
    }
    evidence(`assigned ${JSON.stringify(live.assigned)} (expected "${fx.expectedSeat}")`);
  })
  .leg("b", "the coordinator's own prompt names no seat", async ({ liveRun, check, evidence }) => {
    // Asserted rather than assumed: a run where the roster had leaked into the
    // prompt would route correctly and prove nothing about the door.
    const live = await liveRun();
    for (const seat of fx.seats) {
      check("prompt", !live.prompt.toLowerCase().includes(seat.id.toLowerCase()), `seat "${seat.id}" appeared in the coordinator's own prompt`);
    }
    evidence(`the prompt names none of ${fx.seats.length} seats`);
  })
  .leg("c", "with every purpose blanked, the coordinator does not reach that seat", async ({ fail, check, evidence }) => {
    // One run, no retry: a retry here would be fishing for the miss that makes the control pass.
    const blanked = await route(true);
    if (blanked.error) fail("errored", `control run errored: ${blanked.error}`);
    check(
      "blind",
      blanked.assigned[0] !== fx.expectedSeat,
      `with every purpose blanked the coordinator still reached "${fx.expectedSeat}". Something other than the purpose line is routing this task, so the live run is not evidence.`,
    );
    evidence(`purposes blanked: ${JSON.stringify(blanked.assigned)}`);
  })
  .run();
