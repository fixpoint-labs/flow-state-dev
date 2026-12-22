/**
 * Goal check — two copies of one flow definition, differing only in the
 * settings they were created with, behave differently and read only their own
 * knobs; and those settings never leave the process.
 *
 * Real path, no mocking, no model, out of CI. See goal.md for the contract.
 * Built on the goal DSL: setup opens on-disk SQLite stores the legs share;
 * legs a–d are goal.md's Signal (a)–(d).
 *
 * Run: pnpm tsx goals/flow-instances/settings-travel-with-the-copy/run.mts
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFlowApiRouter, createFlowRegistry, type StoreRegistry } from "@flow-state-dev/engine";
import { createSQLiteStores } from "@flow-state-dev/store-sqlite/host";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { loadFixture, waitForRequestStatus, silentLogger, stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { auditDefinition, seatDefinition, seatWork } from "./fixtures/seats";
import { errorText } from "@flow-state-dev/core/helpers";

type Seat = { id: string; config: Record<string, unknown> };
type Fixture = {
  userId: string;
  note: string;
  east: Seat;
  west: Seat;
  defaulted: Seat & { expectedRetries: number };
  typo: { id: string; badKey: string };
};

stripIntentOverrides();

const fixture = loadFixture<Fixture>(import.meta.url);

const mint = (seat: Seat) =>
  seatDefinition({ id: seat.id, config: seat.config as never }) as unknown as FlowInstance;

function host(stores: StoreRegistry, ...flows: FlowInstance[]) {
  const registry = createFlowRegistry();
  registry.registerMany(flows);
  return createFlowApiRouter({ registry, stores, runtimeConfig: { logger: silentLogger } } as never);
}

type Router = ReturnType<typeof createFlowApiRouter>;

async function act(router: Router, address: string, sessionId: string): Promise<Response> {
  const path = [address, sessionId, "actions", "run"];
  return router.POST(
    new Request(`http://goal/api/flows/${path.join("/")}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: fixture.userId, input: { note: fixture.note } })
    }),
    { params: { path } }
  );
}

async function get(router: Router, path: string[]): Promise<{ status: number; body: unknown }> {
  const res = await router.GET(new Request(`http://goal/api/flows/${path.join("/")}`), {
    params: { path }
  });
  return { status: res.status, body: await res.json() };
}

/** What the copy actually ran on, through the public `/state` route. */
async function ranOn(router: Router, sessionId: string) {
  const { status, body } = await get(router, ["sessions", sessionId, "state"]);
  const seen = (body as { clientData?: { session?: Record<string, unknown> } }).clientData?.session;
  return { status, ranOn: seen?.ranOn, routedTo: seen?.routedTo, runs: seen?.runs };
}

/** What a copy's settings SHOULD read as, rendered the way the blocks render them. */
function expected(seat: Seat) {
  const harness = seat.config.harness as string;
  const model = seat.config.model as string;
  return {
    ranOn: `${harness}/${model}`,
    routedTo: harness === "claude-code" ? `claude:${model}` : `${harness}:${model}`
  };
}

const close = (stores: StoreRegistry) => (stores as unknown as { close(): void }).close();
const seats = [fixture.east, fixture.west, fixture.defaulted];
const sessions: Record<string, string> = {
  [fixture.east.id]: "s_east",
  [fixture.west.id]: "s_west",
  [fixture.defaulted.id]: "s_defaulted"
};

await goal("flow-instances › a copy's settings travel with it, and go nowhere else", { model: "n/a", issue: "FIX-1331" })
  .setup(({ defer }) => {
    const dir = mkdtempSync(join(tmpdir(), "fsd-seat-config-"));
    const dbFile = join(dir, "goal.db");
    // Leg b reopens the file, so the stores the legs read live in one holder.
    const db = { stores: createSQLiteStores({ filename: dbFile }) as unknown as StoreRegistry };
    defer(() => close(db.stores));
    return { db, dbFile };
  })
  .leg("a", "three copies of one definition share one block graph and carry three distinct bags", ({ check, evidence }) => {
    const minted = seats.map(mint);
    for (const instance of minted) {
      const block = (instance.actions as { run: { block: unknown } }).run.block;
      check("graph", block === seatWork, `${instance.id}: action block is a per-copy rebuild, not the shared graph`);
    }
    const bags = minted.map((i) => JSON.stringify(i.config));
    check("bags", new Set(bags).size === bags.length, "two copies ended up with the same bag");
    // The defaulted copy omitted `retries` and must read the schema's default,
    // not a bare absence.
    const defaulted = minted[2]!.config as { retries?: number };
    check("default", defaulted.retries === fixture.defaulted.expectedRetries, `the defaulted copy reads retries=${String(defaulted.retries)}`);
    evidence(`three copies of one definition share one block graph and carry three distinct bags`);
  })
  .leg("b", "each copy runs on its own knobs, read back after a restart", async ({ db, dbFile, check, evidence }) => {
    {
      const router = host(db.stores, ...seats.map(mint));
      for (const seat of seats) {
        const res = await act(router, seat.id, sessions[seat.id]!);
        const body = (await res.json()) as { request?: { id: string } };
        check("accepted", res.status === 202, `${seat.id}: expected 202, got ${res.status}`);
        const status = await waitForRequestStatus(db.stores, body.request?.id ?? "");
        check("completed", status === "completed", `${seat.id}: request ended ${status}`);
      }
      evidence("each copy ran the same action through the real HTTP route");
    }

    close(db.stores);
    db.stores = createSQLiteStores({ filename: dbFile }) as unknown as StoreRegistry;
    const router = host(db.stores, ...seats.map(mint));
    const others = (seat: Seat) => seats.filter((s) => s.id !== seat.id).map(expected);
    for (const seat of seats) {
      const seen = await ranOn(router, sessions[seat.id]!);
      const want = expected(seat);
      check("state", seen.status === 200, `${seat.id}: /state returned ${seen.status}`);
      // The nested tap and the routed branch each recorded this copy's knobs.
      check("own", seen.ranOn === want.ranOn, `${seat.id}: nested tap ran on ${String(seen.ranOn)}, wanted ${want.ranOn}`);
      check("own", seen.routedTo === want.routedTo, `${seat.id}: routed branch recorded ${String(seen.routedTo)}, wanted ${want.routedTo}`);
      // Reading correctly proves nothing on its own — the sibling's value must
      // be ABSENT, since one shared bag would show up as a value that is right
      // for somebody.
      for (const other of others(seat)) {
        check("sibling", !(seen.ranOn === other.ranOn || seen.routedTo === other.routedTo), `${seat.id}: read a sibling copy's knobs (${String(seen.ranOn)})`);
      }
      check("runs", seen.runs === 1, `${seat.id}: ran ${String(seen.runs)} times`);
    }
    evidence("after reopening the store on a fresh host, each copy's nested tap and routed branch show its own harness and model, and no sibling's");
  })
  .leg("c", "the settings never leave the process", async ({ db, dbFile, check, over, evidence }) => {
    const router = host(db.stores, ...seats.map(mint));
    const { body } = await get(router, []);
    const listing = (body as { flows: Array<Record<string, unknown>> }).flows;
    // An empty listing carries no config too. Floor it on each minted copy's
    // own entry, so "no entry carries config" read the copies it is about.
    for (const seat of seats) over(`${seat.id}'s listing entry`, listing.filter((e) => e.id === seat.id));
    for (const entry of listing) {
      check("listing", !Object.hasOwn(entry, "config"), `${String(entry.id)}: listing carries config`);
    }
    // Not just "the endpoint omits the key": the value must be nowhere on the
    // wire, and nowhere on disk. The whole database file is the haystack, so a
    // record written under any name is caught.
    const onDisk = readFileSync(dbFile, "latin1");
    const wire = JSON.stringify(body);
    for (const seat of seats) {
      const secret = seat.config.apiKey as string;
      check("wire", !wire.includes(secret), `${seat.id}: the flow listing leaked its apiKey`);
      check("disk", !onDisk.includes(secret), `${seat.id}: its apiKey was written to the store`);
    }
    evidence("the unauthenticated flow listing carries no config key, and no copy's credential appears anywhere on the wire or in the database file");
  })
  .leg("d", "a bad bag refuses at the mint, before any request exists", ({ check, fail, evidence }) => {
    const typoBag: Record<string, unknown> = { ...(fixture.east.config as object) };
    typoBag[fixture.typo.badKey] = typoBag.harness;
    delete typoBag.harness;

    let refusal = "";
    try {
      seatDefinition({ id: fixture.typo.id, config: typoBag as never });
      fail("typo", "a bag with an undeclared key was accepted");
    } catch (err) {
      refusal = errorText(err);
    }
    for (const fragment of ["seat", fixture.typo.id, fixture.typo.badKey]) {
      check("typo", refusal.includes(fragment), `the typo refusal does not name "${fragment}": ${refusal}`);
    }

    // The same block on a LOOSER flow: refused per copy, at the mint of the one
    // that omits the field — and NOT where the two definitions were written.
    let blockRefusal = "";
    try {
      auditDefinition({ id: "audit-1", config: { harness: "codex" } as never });
      fail("block", "a bag no block could read was accepted");
    } catch (err) {
      blockRefusal = errorText(err);
    }
    for (const fragment of ["audit", "audit-1"]) {
      check("block", blockRefusal.includes(fragment), `the block refusal does not name "${fragment}": ${blockRefusal}`);
    }
    // It must name a DECLARING block. Which one is the walk's order — the four
    // share one schema reference and dedupe to a single collected entry — so
    // the contract is "a block that declared the requirement", not a fixed name.
    const declaring = ["seat-record-harness", "seat-by-harness", "seat-branch-claude", "seat-branch-other"];
    check("block", declaring.some((name) => blockRefusal.includes(`"${name}"`)), `the block refusal names no declaring block: ${blockRefusal}`);
    // …and the copy that DOES supply it runs, on the same definition. Graded
    // rather than left to throw: a refusal here is a real finding (one copy's
    // bag leaking into the next), and a crash would report less than a bullet.
    try {
      const ok = auditDefinition({
        id: "audit-2",
        config: { harness: "codex", model: "gpt-5.4" } as never
      });
      check("satisfied", (ok.config as { model?: string }).model === "gpt-5.4", `the satisfied audit copy carries ${JSON.stringify(ok.config)}`);
    } catch (err) {
      fail("satisfied", `a copy that supplies every setting was refused: ${errorText(err)}`);
    }
    evidence(
      "a typo'd knob refuses at the line that mints the copy, naming the flow, the id and the key; " +
        "a bag a block cannot read refuses naming the block, per copy, while a copy that supplies it mints fine"
    );
  })
  .run();
