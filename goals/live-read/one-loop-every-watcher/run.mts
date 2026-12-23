/**
 * live read › one loop, every watcher (FIX-2551).
 *
 * One `serve()` host on a bound port with Kitchen Sink's workforce tree and
 * claude-code-style's pins resource, on the crossing double, so push covers
 * every topic and no timer runs. Five watchers, each through its own caller's
 * code, each on its own credential so its reads are counted at its fetcher
 * (requests the server answers, never `read` calls against a fake):
 *
 *   rp  React's `Roster` panel, live, rendered by react-dom over happy-dom, read off the rows it draws
 *   rw  Workforce's `watchRoster`, read off what it reports (it, and tm, read the roster view)
 *   sm  Shift Manager's roster watch (`useRoster`), under its real `LabProvider`, read off what it reports
 *   tm  the Teammates lab's list's roster watch (`useWorkforce` under its `AppProvider`)
 *   cc  the claude-code-style lab's `watchPins`
 *
 * Alice's other tab writes as an app does, with no roster session: hires
 * through the workforce client, on the roster flow the workers collection's
 * `runBy` names, and pins through the pins resource's default write
 * (FIX-2624). Only the React panel, which reads a session's collection, is
 * handed a roster session the page makes for it.
 *
 * It writes:
 *
 *   a  — a burst: 50 hires (the roster) and 50 pins (your user resource), each
 *        landing while every watcher's read is held in flight. Each watcher
 *        of what changed reads at most twice for its burst; each watcher of
 *        the other makes 0 reads; once quiet, each shows what the store holds.
 *   b  — one failed read: each watcher's next read answers 503, one write
 *        wakes it (a hire, then a pin), and no notice follows. Each shows
 *        the change within 2 s.
 *
 * Controls (each runs this file again with a patch applied as it loads):
 *   GOAL_CONTROL=no-coalesce   every notice reads at once: a:burst must FAIL.
 *   GOAL_CONTROL=rule-says-no  the path rule rules every path out: a:equals-store must FAIL.
 *   GOAL_CONTROL=no-retry      a failed read waits for the next change: b:recovers must FAIL.
 *
 * Built on the goal DSL: setup serves the host and mounts the watchers; legs a
 * and b write, and each check is a tag naming its watcher (`a:burst rp`).
 */
import { Window } from "happy-dom";
import * as React from "react";
import { createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createClient, type Client } from "@flow-state-dev/client";
import { createFlowApiRouter, createFlowRegistry, type StoreRegistry } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { serve, type ServeHandle } from "@flow-state-dev/node";
import { Roster } from "@flow-state-dev/workforce/react";
import { createWorkforceClient, ROSTER_FLOW, rosterView, type RosterEntry } from "@flow-state-dev/workforce/browser";
import { PROJECTS_FLOW } from "@flow-state-dev/projects/browser";
import { crossingBus } from "../../lib/crossing-bus.mts";
import { kitFlows, type ModulePatch } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";
import { kitchenSinkWorkforce } from "../../../apps/kitchen-sink/lib/workforce-kit.ts";
import { LabProvider } from "../../../packages/shift-manager/src/lib/lab-data.tsx";
import { useRoster } from "../../../packages/shift-manager/src/lib/roster.ts";
import { AppProvider as TmAppProvider } from "../../../packages/teammates/src/app/index.ts";
import { useWorkforce as useTmWorkforce } from "../../../packages/teammates/src/lib/roster.ts";
import { AppProvider as CcAppProvider, usePins as useCcPins } from "../../../labs/claude-code-style/src/app/index.ts";
import { defineFlow } from "@flow-state-dev/core";
import { appPins } from "../../../labs/claude-code-style/flows/user-marks.mts";
import { sleep } from "../../lib/time.mts";

const BURST = 50;
const MAX_READS_PER_BURST = 2;
const RECOVER_MS = 2_000;
/** Leg b's window closes once no notice has reached a watcher for this long... */
const QUIET_MS = 200;
/** ...or this long after the write, whichever comes first. */
const CLOSE_CAP_MS = 3_000;
const ORG = "acme";

const PATCHES: Record<string, ModulePatch[]> = {
  // No queue: every notice heard starts a read of its own.
  "no-coalesce": [{ module: "packages/client/src/live/coalesce.ts", from: String.raw`if \(!running\) return run\(notice\);`, to: "return run(notice);" }],
  // The path rule (`mayHold`, in contracts since FIX-2734) says no to every path, even with nothing ruled out.
  "rule-says-no": [{ module: "packages/contracts/src/types/view-hearing.ts", from: String.raw`if \(roots === undefined\) return true;`, to: "return false;" }],
  // A failed read schedules nothing: it waits for the next change.
  "no-retry": [
    {
      module: "packages/client/src/live/live-read.ts",
      from: String.raw`retry = setTimeout\(\(\) => reads\.request\(null\), backoffDelay\(failures\)\);`,
      to: "void backoffDelay;",
    },
  ],
};

const happy = new Window();
// tsx compiles the apps' `.tsx` files with the classic JSX transform, which calls the global `React`.
Object.assign(globalThis, { window: happy, document: happy.document, IS_REACT_ACT_ENVIRONMENT: false, React });

// ---------------------------------------------------------------------------
// Each watcher's credential, and the one request that is its read
// ---------------------------------------------------------------------------

type Watcher = "rp" | "rw" | "sm" | "tm" | "cc";
const WATCHERS: readonly Watcher[] = ["rp", "rw", "sm", "tm", "cc"];
const ROSTER_WATCHERS: readonly Watcher[] = ["rp", "rw", "sm", "tm"];
const TOKENS: Record<string, string> = { "tok-rp": "alice", "tok-rw": "alice", "tok-sm": "alice", "tok-tm": "alice", "tok-cc": "alice", "tok-tab": "alice" };
const tokenOf = (w: Watcher) => `tok-${w}`;

/**
 * Whether `url` is one read of what watcher `w` shows: the panel's read of the roster's own
 * collection, a roster view call (each roster watch follows the view, FIX-2623, Shift Manager's
 * among them), the pins read.
 */
function isReadOf(w: Watcher, url: string): boolean {
  if (w === "cc") return url.includes("/resources/user/lab-pins");
  if (w === "rp") return url.includes("workforceWorkers") && !url.includes("workforceStandardWorkers");
  return url.includes(`/api/flows/${rosterView.flow}/views/${rosterView.view}`);
}

const reads = new Map<Watcher, number[]>(WATCHERS.map((w) => [w, []]));
/** While set, each watcher's read is answered only once `release` runs. */
let held: Promise<void> | undefined;
let release: () => void = () => {};
/** Watchers whose every read answers 503, while a write's notices land. */
const failing = new Set<Watcher>();
/** How many reads each watcher had answered 503 while it was failing. */
const failedReads = new Map<Watcher, number>();
/** When each notice frame reached each watcher's socket. */
const notices = new Map<Watcher, number[]>(WATCHERS.map((w) => [w, []]));
/** The watcher each push ticket was minted for, from the mint's answer at its fetcher. */
const ticketOf = new Map<string, Watcher>();

const realFetch = globalThis.fetch;
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const auth = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get("authorization") ?? "";
  const w = WATCHERS.find((candidate) => auth === `Bearer ${tokenOf(candidate)}`);
  if (w !== undefined && isReadOf(w, url)) {
    reads.get(w)!.push(Date.now());
    if (failing.has(w)) {
      failedReads.set(w, (failedReads.get(w) ?? 0) + 1);
      return new Response(JSON.stringify({ error: "down" }), { status: 503, headers: { "content-type": "application/json" } });
    }
    if (held !== undefined) await held;
  }
  if (w !== undefined && url.includes("/stream")) {
    const response = await realFetch(input, init);
    const ticket = (await response.clone().json().catch(() => undefined)) as { ticket?: unknown } | undefined;
    if (typeof ticket?.ticket === "string") ticketOf.set(ticket.ticket, w);
    return response;
  }
  return realFetch(input, init);
};

// Each watcher's socket, known by the ticket it subscribes with: every notice frame it receives
// is recorded, so leg b can check that no notice reached a watcher after its window closed.
const realSend = WebSocket.prototype.send;
const tagged = new WeakSet<WebSocket>();
WebSocket.prototype.send = function (this: WebSocket, data: Parameters<WebSocket["send"]>[0]) {
  const sent = typeof data === "string" ? (JSON.parse(data) as { type?: unknown; ticket?: unknown }) : undefined;
  const w = sent?.type === "subscribe" && typeof sent.ticket === "string" ? ticketOf.get(sent.ticket) : undefined;
  if (w !== undefined && !tagged.has(this)) {
    tagged.add(this);
    this.addEventListener("message", (event) => {
      const frame = JSON.parse(String((event as MessageEvent).data)) as { type?: unknown };
      if (frame.type === "notice") notices.get(w)!.push(Date.now());
    });
  }
  return realSend.call(this, data);
};

// ---------------------------------------------------------------------------
// The host and the watchers
// ---------------------------------------------------------------------------

type Host = { handle: ServeHandle; base: string; stores: StoreRegistry };

async function host(): Promise<Host> {
  const copies = await kitFlows([kitchenSinkWorkforce()]);
  const registry = createFlowRegistry();
  for (const copy of copies) registry.register(copy);
  // The lab's pins: a user resource the host declares, written through the default write flow.
  registry.register(defineFlow({ kind: PROJECTS_FLOW, resources: { appPins }, actions: {} } as never)() as never);
  const stores: StoreRegistry = { ...createInMemoryStores(), bus: crossingBus() };
  const router = createFlowApiRouter({
    registry,
    stores,
    staleSweepIntervalMs: 0,
    resolvePrincipal: (context) => {
      const token = (context.request?.headers.get("authorization") ?? "").replace(/^Bearer /, "");
      return TOKENS[token] !== undefined ? { userId: TOKENS[token]!, orgId: ORG } : null;
    },
  });
  const handle = await serve(router, { port: 0, host: "127.0.0.1", handleSignals: false, shutdownGraceMs: 200, push: true });
  return { handle, base: `http://127.0.0.1:${handle.port}`, stores };
}

function clientOf(on: Host, token: string): Client {
  return createClient({
    userId: TOKENS[token]!,
    baseUrl: on.base,
    fetcher: (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("authorization", `Bearer ${token}`);
      return globalThis.fetch(input, { ...init, headers });
    },
  });
}

/** What each watcher shows now, with when it last changed. */
type Shown = { ids: string[]; at: number };
const shown = new Map<Watcher, Shown>(WATCHERS.map((w) => [w, { ids: [], at: 0 }]));
const show = (w: Watcher, ids: readonly string[]) => {
  const sorted = [...ids].sort();
  if (JSON.stringify(sorted) !== JSON.stringify(shown.get(w)!.ids)) shown.set(w, { ids: sorted, at: Date.now() });
};
/** How many rows the React panel's last read drew. */
let rpCount = 0;

function mount(on: Host, rosterSession: string): () => void {
  // React: the live Roster panel, read off the rows it draws.
  const rpContainer = happy.document.createElement("div");
  const rpRoot: Root = createRoot(rpContainer as unknown as Element);
  rpRoot.render(createElement(Roster, { sessionId: rosterSession, collectionRef: "workforceWorkers", client: clientOf(on, tokenOf("rp")), live: true } as never));
  // The panel draws the org inventory's row shape; the user's roster rows it read are drawn as unreadable
  // ones, counted. So it shows how many rows its last read held: one per worker.
  const rpTimer = setInterval(() => {
    if (rpContainer.querySelector("[data-panel='roster']") === null) return;
    const drawn = rpContainer.querySelectorAll("[data-worker-id]").length;
    const unreadable = Number(rpContainer.querySelector("[data-roster-problems]")?.getAttribute("data-roster-problems") ?? 0);
    rpCount = drawn + unreadable;
  }, 5);

  // Workforce: the roster watch, read off what it reports.
  const stopRw = createWorkforceClient(clientOf(on, tokenOf("rw"))).watchRoster((entries: RosterEntry[]) =>
    show("rw", entries.filter((e) => !e.standard).map((e) => e.id)),
  );

  // Shift Manager: its roster watch under its real provider, read off what it reports.
  function Probe() {
    const roster = useRoster();
    const entries = roster !== undefined && "entries" in roster ? roster.entries : undefined;
    useEffect(() => {
      if (entries !== undefined) show("sm", entries.filter((e) => !e.standard).map((e) => e.id));
    }, [entries]);
    return null;
  }
  const smContainer = happy.document.createElement("div");
  const smRoot: Root = createRoot(smContainer as unknown as Element);
  smRoot.render(createElement(LabProvider, { connection: { userId: "alice", bearerToken: tokenOf("sm"), baseUrl: on.base }, children: createElement(Probe) }));

  // Teammates: its roster screen's watch, under its provider.
  function TmRoster() {
    const workforce = useTmWorkforce();
    useEffect(() => workforce.watchRoster((rows: RosterEntry[]) => show("tm", rows.filter((row) => !row.standard).map((row) => row.id))), [workforce]);
    return null;
  }
  const tmClient = clientOf(on, tokenOf("tm"));
  const tmRoot: Root = createRoot(happy.document.createElement("div") as unknown as Element);
  tmRoot.render(createElement(TmAppProvider, { client: tmClient, children: createElement(TmRoster) }));
  const stopTm = () => tmRoot.unmount();

  // claude-code-style: your pins, as its screen's `usePins` reads them.
  function CcPins() {
    const pins = useCcPins();
    useEffect(() => {
      if (pins !== undefined) show("cc", pins);
    }, [pins]);
    return null;
  }
  const ccRoot: Root = createRoot(happy.document.createElement("div") as unknown as Element);
  ccRoot.render(createElement(CcAppProvider, { client: clientOf(on, tokenOf("cc")), children: createElement(CcPins) }));
  const stopCc = () => ccRoot.unmount();

  return () => {
    clearInterval(rpTimer);
    rpRoot.unmount();
    smRoot.unmount();
    stopRw();
    stopTm();
    stopCc();
  };
}

/** Wait until no watcher has read for `quietMs` (15 s at most). */
async function quiet(quietMs = 400): Promise<void> {
  const giveUpAt = Date.now() + 15_000;
  for (;;) {
    const last = Math.max(0, ...WATCHERS.map((w) => reads.get(w)!.at(-1) ?? 0));
    const wait = Math.min(last + quietMs, giveUpAt) - Date.now();
    if (wait <= 0) return;
    await sleep(wait);
  }
}

const readsSince = (w: Watcher, from: number) => reads.get(w)!.filter((at) => at >= from).length;

async function waitFor(check: () => boolean, withinMs: number): Promise<boolean> {
  const deadline = Date.now() + withinMs;
  while (!check()) {
    if (Date.now() > deadline) return false;
    await sleep(10);
  }
  return true;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/** Each check printed as it is graded, PASS or FAIL, as a reader follows the run. */
const checker =
  (leg: string, { check }: LegContext) =>
  (name: string, ok: boolean, detail: string): void => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${leg}:${name} — ${detail}`);
    check(name, ok, detail);
  };

const ROSTER_TAGS = (what: string) => ROSTER_WATCHERS.map((w) => `${what} ${w}`);
const ALL_TAGS = (what: string) => WATCHERS.map((w) => `${what} ${w}`);

await goal("live-read › one loop, every watcher", { model: "n/a", issue: "FIX-2551" })
  .control("no-coalesce", { patches: PATCHES["no-coalesce"], mustFail: ALL_TAGS("a:burst") })
  // The path rule now gates every watcher's read, the pins watcher's too: every read stops, so every check goes red.
  .control("rule-says-no", {
    patches: PATCHES["rule-says-no"],
    mustFail: ROSTER_TAGS("a:equals-store"),
    alsoRed: [...ALL_TAGS("a:burst"), "a:equals-store cc", ...ALL_TAGS("b:failed"), ...ALL_TAGS("b:recovers")],
  })
  .control("no-retry", { patches: PATCHES["no-retry"], mustFail: ALL_TAGS("b:recovers") })
  .setup(async ({ defer }) => {
    const on = await host();
    defer(() => on.handle.close());
    const tab = clientOf(on, "tok-tab");
    const tabWorkforce = createWorkforceClient(tab);
    // The React panel reads a session's collection, and no read makes a session any more (FIX-2624),
    // so the page makes the roster session it hands the panel, as a session-addressed read does today.
    const rosterSession = await tab.flow(ROSTER_FLOW).createSession();
    // A hire as an app writes one: through the workforce client, on the roster flow the workers'
    // `runBy` names, in alice's write session.
    const hire = (id: string) => tabWorkforce.hire({ id, flow: "agent", description: id });
    const pin = (id: string) => tab.resource(appPins).update((s) => ({ pinned: [...s.pinned, id] }));

    const unmount = mount(on, rosterSession.id);
    defer(unmount);
    const mounted = await waitFor(() => ROSTER_WATCHERS.every((w) => reads.get(w)!.length > 0) && reads.get("cc")!.length > 0, 15_000);
    if (!mounted) throw new Error(`setup: not every watcher read on open (${WATCHERS.map((w) => `${w}:${reads.get(w)!.length}`).join(" ")})`);
    await quiet();
    return { tab, tabWorkforce, hire, pin, storeRoster: [] as string[] };
  })
  .leg("a", "a burst of 50 writes each reads at most twice per watcher of what changed, none for the other, and every watcher ends equal to the store", async (ctx) => {
    const check = checker("a", ctx);
    const { tab, tabWorkforce, hire, pin } = ctx;
    // a — two bursts, each landing while every read is held in flight.
    const burst = async (what: string, write: (i: number) => Promise<unknown>) => {
      held = new Promise<void>((resolve) => (release = resolve));
      const from = Date.now();
      for (let i = 0; i < BURST; i++) await write(i);
      const written = Date.now();
      // Give the last notice time to reach every socket before the reads land.
      await sleep(200);
      release();
      held = undefined;
      // The held reads land now, and each queued one starts after: quiet is measured from here.
      await sleep(400);
      await quiet();
      const done = Date.now();
      return { what, from, written, done };
    };
    const roster = await burst("roster", (i) => hire(`w${String(i).padStart(2, "0")}`));
    const pins = await burst("pins", (i) => pin(`t${String(i).padStart(2, "0")}`));

    for (const w of ROSTER_WATCHERS) {
      const n = reads.get(w)!.filter((at) => at >= roster.from && at < pins.from).length;
      check(`burst ${w}`, n >= 1 && n <= MAX_READS_PER_BURST, `${n} reads for ${BURST} hires`);
      const m = reads.get(w)!.filter((at) => at >= pins.from).length;
      // A pin is no roster write: the pins burst is unrelated to every roster watcher.
      check(`unrelated ${w}`, m === 0, `${m} reads for ${BURST} pins${m > 0 ? ` (at +${reads.get(w)!.filter((at) => at >= pins.from).map((at) => at - pins.from).join(", +")} ms; burst took ${pins.done - pins.from} ms)` : ""}`);
    }
    {
      const n = readsSince("cc", pins.from);
      check("burst cc", n >= 1 && n <= MAX_READS_PER_BURST, `${n} reads for ${BURST} pins`);
      const m = reads.get("cc")!.filter((at) => at >= roster.from && at < pins.from).length;
      check("unrelated cc", m === 0, `${m} reads for ${BURST} hires`);
    }

    const storeRoster = (await tabWorkforce.roster()).filter((e) => !e.standard).map((e) => e.id).sort();
    ctx.storeRoster.push(...storeRoster);
    const storePins = [...(await tab.resource(appPins).state()).pinned].sort();
    check("equals-store rp", rpCount === storeRoster.length, `drew ${rpCount} rows for ${storeRoster.length} workers`);
    for (const w of ["rw", "sm", "tm"] as const) {
      const ids = shown.get(w)!.ids;
      check(`equals-store ${w}`, JSON.stringify(ids) === JSON.stringify(storeRoster), `shows ${ids.length} of ${storeRoster.length} workers`);
    }
    check("equals-store cc", JSON.stringify(shown.get("cc")!.ids) === JSON.stringify(storePins), `shows ${shown.get("cc")!.ids.length} of ${storePins.length} pins`);
  })
  .leg("b", "after one failed read, woken by one write and no notice after, each watcher shows the change within 2 s", async (ctx) => {
    const check = checker("b", ctx);
    const { hire, pin, storeRoster } = ctx;
    // b — one failed read each, woken by one write, and then no notice: the roster's watchers by a
    // hire, then the pins' watcher by a pin.
    const recover = async (who: readonly Watcher[], write: () => Promise<unknown>, shows: (w: Watcher) => boolean) => {
      for (const w of who) {
        failing.add(w);
        failedReads.set(w, 0);
      }
      const from = Date.now();
      await write();
      // Every read fails until the write's notices have stopped reaching the watchers (one write
      // sends several, and a watcher may hear them all): QUIET_MS with none, at most CLOSE_CAP_MS.
      // After the close only a retry can show the change; a notice after it fails the watcher.
      const writtenAt = Date.now();
      const capAt = writtenAt + CLOSE_CAP_MS;
      for (;;) {
        const last = Math.max(writtenAt, ...who.map((w) => notices.get(w)!.at(-1) ?? 0));
        const wait = Math.min(last + QUIET_MS, capAt) - Date.now();
        if (wait <= 0) break;
        await sleep(wait);
      }
      for (const w of who) failing.delete(w);
      const closedAt = Date.now();
      const quietAtClose = who.every((w) => (notices.get(w)!.at(-1) ?? 0) <= closedAt - QUIET_MS);
      const shownAt = new Map<Watcher, number>();
      await waitFor(() => {
        for (const w of who) if (!shownAt.has(w) && shows(w)) shownAt.set(w, Date.now());
        return shownAt.size === who.length;
      }, RECOVER_MS);
      // Graded per watcher, so a control that leaves one watcher green shows which.
      for (const w of who) {
        const n = failedReads.get(w) ?? 0;
        const heard = notices.get(w)!.filter((at) => at >= from && at <= closedAt).length;
        check(
          `failed ${w}`,
          n > 0 && heard > 0,
          `${n} read(s) answered 503 while ${heard} notice(s) reached it; window closed ${closedAt - writtenAt} ms after the write${quietAtClose ? "" : " at the cap, not quiet"}`,
        );
        const at = shownAt.get(w);
        const late = notices.get(w)!.filter((t) => t > closedAt && t <= (at ?? Date.now())).length;
        check(
          `recovers ${w}`,
          at !== undefined && late === 0,
          at === undefined
            ? `not within ${RECOVER_MS} ms of the window's close`
            : late > 0
              ? `${late} notice(s) reached it after the window closed, before it showed the change`
              : `showed the change ${at - closedAt} ms after the window closed, with no notice after it`,
        );
      }
    };


    await recover(ROSTER_WATCHERS, () => hire("after-failure"), (w) =>
      w === "rp" ? rpCount === storeRoster.length + 1 : shown.get(w)!.ids.includes("after-failure"),
    );
    await recover(["cc"], () => pin("after-failure"), () => shown.get("cc")!.ids.includes("after-failure"));
  })
  .run();
