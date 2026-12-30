/**
 * realtime › app views read on a notice (FIX-2466).
 *
 * One `serve()` host on a bound port, on the default in-memory bus (which
 * covers an app that runs as one process, so no view keeps its fallback timer
 * while its socket is open: FIX-2545), and the Workstation's views that this
 * change moved, driven directly with real clients (Node's `fetch` and
 * `WebSocket`): its conversation (whether it is answering, from workforce's
 * session turns view), its divider (the history summary, by `useResource` with
 * the session's id), both read by the conversation's follower, and its Talk
 * lines (`useTalk`, workforce's worker messages view), under its `AppProvider`,
 * rendered by react-dom over happy-dom. The conversation and the Talk lines
 * each have their own client, whose fetcher counts the reads it makes.
 *
 *   a  — another session writes: a slow turn in the watched session, a
 *        message in the log. Each view shows it within 1 s of the write. Then
 *        a 10 s idle window: every view makes 0 reads.
 *   b  — a reply of 200 items, then one of 2, in the watched session: each
 *        request view makes as many reads during the long reply as during
 *        the short one.
 *   c  — the same views on a host whose bus doesn't cross (the crossing
 *        double turned off): a turn and a message show within the view's old
 *        pace + 1 s.
 *
 * Controls (each runs this file again with a patch applied as it loads):
 *   GOAL_CONTROL=timer       each live read keeps a fixed timer with the socket up: a's 0-reads must FAIL.
 *   GOAL_CONTROL=every-kind  the live reads read on every notice on their topic: b must FAIL.
 *
 * Built on the goal DSL as one `.it`: the legs run in turn on shared hosts, and
 * each assertion keeps its tag (`a:within-1s`, …); a control must redden exactly
 * its own. `--list` prints the controls.
 */
import "../../lib/react-global.mts";
import { Window } from "happy-dom";
import { createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { createClient, type Client } from "@flow-state-dev/client";
import { createFlowApiRouter, createFlowRegistry, type StoreRegistry } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { serve, type ServeHandle } from "@flow-state-dev/node";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import {
  workerMessagesResources,
  WORKER_MESSAGES_RESOURCE,
} from "@flow-state-dev/workforce";
import { crossingBus } from "../../lib/crossing-bus.mts";
import { kitFlows, type ModulePatch } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { AppProvider as TmAppProvider, ConversationFollower as TmConversationFollower, useConversation as useTmConversation } from "../../../packages/workstation/src/app/index.ts";
import type { ConversationView } from "../../../packages/workstation/src/lib/conversation.ts";
import { useTalk } from "../../../packages/workstation/src/lib/talk.ts";
import { testbedFolders, testbedWorkforce } from "../../../apps/testbed/lib/workforce-kit.ts";

const BOUND_MS = 1_000;
const IDLE_MS = 10_000;
const ORG = "acme";
// The views that read on a notice are the client's live read (`client.live`): a
// patch to it reaches every one of them.
const LIVE_READ = "packages/client/src/live/live-read.ts";
/** The Talk panel's worker. */
const TALK_WORKER = "researcher";

const PATCHES: Record<string, ModulePatch[]> = {
  // A fixed timer beside the subscription, as a view that kept its poll would.
  timer: [
    {
      module: LIVE_READ,
      from: String.raw`let subscription = subscribeTo\(topics\);`,
      to: "let subscription = subscribeTo(topics); setInterval(() => reads.request(null), pollIntervalMs ?? 1_500);",
    },
  ],
  // Every notice on the topic reads, `items` included.
  "every-kind": [
    {
      module: LIVE_READ,
      from: String.raw`if \(notice === null \|\| heard\(notice\)\) reads\.request\(notice\);`,
      to: "reads.request(notice);",
    },
  ],
};

/** The assertions each control must redden, and the co-failures it may also turn red. */
const CONTROLS: Record<string, { mustFail: string[]; alsoRed?: string[] }> = {
  "timer": { mustFail: ["a:idle-0-reads"] },
  "every-kind": { mustFail: ["b:as-short"] }
};

const happy = new Window();
// tsx compiles the apps' `.tsx` files with the classic JSX transform, which calls the global `React`.
Object.assign(globalThis, { window: happy, document: happy.document, IS_REACT_ACT_ENVIRONMENT: false });

// ---------------------------------------------------------------------------
// The app: a turn that writes `count` messages, holding `holdMs` first; and
// a row in the user's message log. Testbed's workforce, whose roster flow
// and worker flows declare the log, is what the views read it through.
// ---------------------------------------------------------------------------

/** The log, as the roster flow declares it. */
const WRITES = { ...workerMessagesResources };

function deskFlow(): FlowInstance {
  return defineFlow({
    kind: "desk",
    resources: WRITES,
    actions: {
      // A message from the Talk panel's worker that it waits on an answer to (`deadlineAt`), so it is open.
      logMessage: {
        block: handler({
          name: "log-message",
          inputSchema: z.object({ id: z.string() }),
          outputSchema: z.object({}).passthrough(),
          resources: WRITES,
          execute: async ({ id }, ctx) => {
            const at = Date.now();
            await ctx.resources[WORKER_MESSAGES_RESOURCE].create(id, {
              id, exchange: id, from: TALK_WORKER, to: "writer", text: `line ${id}`, at,
              fromSession: ctx.session.identity.id, fromFlow: "desk", toSession: ctx.session.identity.id, toFlow: "desk", hop: 1, status: "delivered", deadlineAt: at + 60_000,
            });
            return {};
          },
        }),
      },
      respond: {
        block: handler({
          name: "respond",
          inputSchema: z.object({ message: z.string(), count: z.number().default(1), holdMs: z.number().default(0) }),
          outputSchema: z.object({}).passthrough(),
          execute: async ({ message, count, holdMs }, ctx) => {
            if (holdMs > 0) await new Promise((r) => setTimeout(r, holdMs));
            // One item at a time, as a streamed reply stores them: each is its own `items` notice.
            for (let i = 0; i < count; i++) {
              ctx.emit.message(`${message} ${i}`);
              await new Promise((r) => setTimeout(r, 5));
            }
            return {};
          },
        }),
      },
    },
  })() as unknown as FlowInstance;
}

type Host = { handle: ServeHandle; base: string; stores: StoreRegistry };

/**
 * A host on `bus`: `"default"` leaves the stores without one, so the router
 * fills the in-memory bus an app on one process runs on; `"not-crossing"` is
 * the crossing double turned off, a bus that doesn't reach every writer.
 */
async function host(bus: "default" | "not-crossing"): Promise<Host> {
  const registry = createFlowRegistry();
  for (const copy of await kitFlows([testbedWorkforce()], undefined, testbedFolders())) registry.register(copy);
  registry.register(deskFlow());
  const memory = createInMemoryStores();
  const notCrossing = crossingBus();
  notCrossing.setCrossing(false);
  const stores: StoreRegistry = bus === "default" ? memory : { ...memory, bus: notCrossing };
  const router = createFlowApiRouter({
    registry,
    stores,
    staleSweepIntervalMs: 0,
    // Every view's own credential is alice's, so each one's reads are counted apart.
    resolvePrincipal: (context) =>
      (context.request?.headers.get("authorization") ?? "").startsWith("Bearer tok-") ? { userId: "alice", orgId: ORG } : null,
  });
  const handle = await serve(router, { port: 0, host: "127.0.0.1", handleSignals: false, shutdownGraceMs: 200 });
  return { handle, base: `http://127.0.0.1:${handle.port}`, stores };
}

type Read = { at: number; url: string };

/** A client of alice's, counting the reads it makes. */
function clientOf(on: Host): { client: Client; reads: Read[] } {
  const reads: Read[] = [];
  const client = createClient({
    userId: "alice",
    baseUrl: on.base,
    fetcher: (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      const isRead = (init?.method ?? "GET") === "GET" || url.includes("/views/");
      if (isRead && !url.includes("/stream") && !url.includes("/capabilities")) reads.push({ at: Date.now(), url });
      return fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), authorization: "Bearer tok-alice" } });
    },
  });
  return { client, reads };
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function firstAt<T>(seen: Array<{ at: number; value: T }>, match: (value: T) => boolean, from: number, withinMs: number): Promise<number | undefined> {
  const deadline = Date.now() + withinMs;
  for (;;) {
    const hit = seen.find((entry) => entry.at >= from && match(entry.value));
    if (hit !== undefined) return hit.at;
    if (Date.now() > deadline) return undefined;
    await delay(10);
  }
}

/** Wait until none of `lists` has grown for `quietMs`. */
async function quiet(lists: Array<{ at: number }[]>, quietMs = 800): Promise<void> {
  for (;;) {
    const last = Math.max(0, ...lists.map((list) => list[list.length - 1]?.at ?? 0));
    const wait = last + quietMs - Date.now();
    if (wait <= 0) return;
    await delay(wait);
  }
}

async function requestDone(on: Host, requestId: string): Promise<number> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const record = await on.stores.request.get(requestId);
    if (record !== undefined && record.status !== "in_progress") return Date.now();
    if (Date.now() > deadline) throw new Error(`setup: request ${requestId} never finished`);
    await delay(5);
  }
}

/** The views under test, each on its own client. */
function mountViews(on: Host, sessionId: string) {
  const record = <T,>() => [] as Array<{ at: number; value: T }>;
  const tm = clientOf(on);
  const tmConversation = record<ConversationView>();
  // Workstation's conversation under its provider: its one follower, as the page mounts one per teammate, and what it read.
  function TmConversationProbe() {
    const view = useTmConversation(sessionId)?.view;
    useEffect(() => {
      if (view !== undefined) tmConversation.push({ at: Date.now(), value: view });
    }, [view]);
    return null;
  }
  const tmRoot: Root = createRoot(happy.document.createElement("div") as unknown as Element);
  tmRoot.render(
    createElement(TmAppProvider, {
      client: tm.client,
      children: [createElement(TmConversationFollower, { key: "follower", sessionId }), createElement(TmConversationProbe, { key: "probe" })],
    }),
  );
  const talk = clientOf(on);
  const tmTalk = record<{ id: string }[]>();
  // Workstation's Talk lines under its provider: the worker's open messages, as its screen reads them.
  function TalkProbe() {
    const rows = useTalk(TALK_WORKER);
    const key = rows === undefined ? null : rows.map((m) => m.id).join(",");
    useEffect(() => {
      if (rows !== undefined) tmTalk.push({ at: Date.now(), value: rows });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    return null;
  }
  const talkRoot: Root = createRoot(happy.document.createElement("div") as unknown as Element);
  talkRoot.render(createElement(TmAppProvider, { client: talk.client, children: createElement(TalkProbe) }));
  const stops = [
    () => tmRoot.unmount(),
    () => talkRoot.unmount(),
  ];
  // The conversation reads its turns through workforce's session turns view.
  const turnReads = (reads: Read[]) => reads.filter((r) => r.url.includes("/views/sessionTurns"));
  return {
    shown: { tmConversation, tmTalk },
    reads: {
      "Workstation conversation (answering)": () => turnReads(tm.reads),
      // The divider's own read: the session's state without its items, for the history summary's mark.
      "Workstation divider": () => tm.reads.filter((r) => r.url.includes("/state") && r.url.includes("include_items=false")),
      "Workstation Talk": () => talk.reads.filter((r) => r.url.includes("/views/workerMessages")),
    } as Record<string, () => Read[]>,
    all: [tm.reads, talk.reads],
    close: () => stops.forEach((stop) => stop()),
  };
}

/** Before the views mount: alice's roster. */
async function opened(writer: Client): Promise<void> {
  await createWorkforceClient(writer).roster();
}

/** Until every view has shown its first read (15 s at most). */
async function mounted(views: ReturnType<typeof mountViews>): Promise<void> {
  const deadline = Date.now() + 15_000;
  const { tmConversation, tmTalk } = views.shown;
  while (![tmConversation, tmTalk].every((seen) => seen.length > 0)) {
    if (Date.now() > deadline) throw new Error(`setup: not every view read on open (${Object.entries(views.shown).map(([name, seen]) => `${name}:${seen.length}`).join(" ")})`);
    await delay(20);
  }
  await delay(500);
}

/** Run `action` in the writer's session; when it landed. */
async function writeIn(writer: Client, sessionId: string, action: string, input: unknown): Promise<number> {
  await (await writer.flow("desk").send(action, input, { sessionId })).wait();
  return Date.now();
}

/** How long after `writtenAt` a view first showed `match` (within `withinMs`); one shown before the write landed reads 0. */
async function shownAfter<T>(seen: Array<{ at: number; value: T }>, match: (value: T) => boolean, writtenAt: number, withinMs = 3_000): Promise<number | undefined> {
  const at = await firstAt(seen, match, 0, withinMs);
  return at === undefined ? undefined : Math.max(0, at - writtenAt);
}

const declared = goal("realtime › app views read on a notice", { model: "n/a" });
for (const [name, grade] of Object.entries(CONTROLS)) declared.control(name, { patches: PATCHES[name]!, ...grade });
await declared.it("each app view reads on a notice of its own kind, and not otherwise", async (ctx) => {
  const { fail, over } = ctx;
  const evidence: string[] = [];
  const hosts: Host[] = [];
  const closers: Array<() => void> = [];
  try {
    // ---------------------------------------------------------------- a, b
    const on = await host("default");
    hosts.push(on);
    const writer = clientOf(on).client;
    const sessionId = (await writer.flow("desk").createSession()).id;
    await (await writer.flow("desk").send("respond", { message: "hello" }, { sessionId })).wait();
    await opened(writer);
    const views = mountViews(on, sessionId);
    closers.push(views.close);
    await mounted(views);
    await quiet(views.all);

    // a · another session writes a slow turn and a message.
    {
      const before = new Map(Object.entries(views.reads).map(([name, reads]) => [name, reads().length]));
      const sent = await writer.flow("desk").send("respond", { message: "slow", holdMs: 1_500 }, { sessionId });
      const startedAt = Date.now();
      const answering = await firstAt(views.shown.tmConversation, (v) => v.running, startedAt - 50, 3_000);
      await requestDone(on, sent.id);
      const loggedAt = await writeIn(writer, sessionId, "logMessage", { id: "msg_a" });
      const message = await shownAfter(views.shown.tmTalk, (v) => v.some((m) => m.id === "msg_a"), loggedAt);
      const lat: Record<string, number | undefined> = {
        "Workstation answering": answering === undefined ? undefined : answering - startedAt,
        "Workstation Talk message": message,
      };
      const graded = over("a:within-1s · each view showing the other session's change", Object.values(lat).filter((v): v is number => v !== undefined));
      for (const [what, ms] of Object.entries(lat)) {
        if (ms === undefined) fail("a:within-1s", `${what} never shown within 3 s`);
        else if (ms >= BOUND_MS) fail("a:within-1s", `${what} shown ${ms} ms after the write (bound ${BOUND_MS})`);
      }
      if (graded.length === Object.keys(lat).length && graded.every((ms) => ms < BOUND_MS)) {
        evidence.push(`a: ${Object.entries(lat).map(([what, ms]) => `${what} ${Math.max(0, ms!)} ms`).join(", ")}`);
      }
      const moved = Object.entries(views.reads).filter(([name, reads]) => reads().length > before.get(name)!);
      over("a:within-1s · views that read on the changes", moved);

      await quiet(views.all);
      const idleFrom = new Map(Object.entries(views.reads).map(([name, reads]) => [name, reads().length]));
      await delay(IDLE_MS);
      const idle = Object.entries(views.reads).map(([name, reads]) => [name, reads().length - idleFrom.get(name)!] as const);
      over("a:idle-0-reads · reads per view over 10 s idle", idle);
      const busy = idle.filter(([, n]) => n > 0);
      if (busy.length > 0) fail("a:idle-0-reads", `${busy.map(([name, n]) => `${name} ${n}`).join(", ")} reads over ${IDLE_MS / 1000} s idle`);
      else evidence.push(`a: 0 reads over ${IDLE_MS / 1000} s idle in each of ${idle.length} views`);
    }

    // b · a 200-item reply, then a 2-item one that takes as long, so the two differ only in items:
    // how a request's own notices (created, settled) coalesce depends on how far apart they land.
    {
      let longTook = 0;
      const during = async (count: number, holdMs = 0): Promise<Map<string, number>> => {
        await quiet(views.all);
        const from = new Map(Object.entries(views.reads).map(([name, reads]) => [name, reads().length]));
        const startedAt = Date.now();
        const sent = await writer.flow("desk").send("respond", { message: `reply-${count}`, count, holdMs }, { sessionId });
        await requestDone(on, sent.id);
        if (holdMs === 0) longTook = Date.now() - startedAt;
        await quiet(views.all);
        return new Map(Object.entries(views.reads).map(([name, reads]) => [name, reads().length - from.get(name)!]));
      };
      const long = await during(200);
      const short = await during(2, longTook);
      const requestViews = ["Workstation conversation (answering)", "Workstation divider"];
      over("b:as-short · request views' reads, long reply", requestViews.map((name) => long.get(name)!));
      const off = requestViews.filter((name) => long.get(name) !== short.get(name));
      if (off.length > 0) fail("b:as-short", `${off.map((name) => `${name} read ${long.get(name)} times for 200 items, ${short.get(name)} for 2`).join("; ")}`);
      if (off.length === 0) {
        evidence.push(`b: request views read ${requestViews.map((name) => long.get(name)).join("/")} times for 200 items, as for 2`);
      }
    }
    views.close();

    // ------------------------------------------------------------------- c
    {
      const plain = await host("not-crossing");
      hosts.push(plain);
      const w = clientOf(plain).client;
      const s = (await w.flow("desk").createSession()).id;
      await (await w.flow("desk").send("respond", { message: "hello" }, { sessionId: s })).wait();
      await opened(w);
      const fallback = mountViews(plain, s);
      closers.push(fallback.close);
      await mounted(fallback);
      const sent = await w.flow("desk").send("respond", { message: "slow", holdMs: 3_000 }, { sessionId: s });
      const startedAt = Date.now();
      const answering = await firstAt(fallback.shown.tmConversation, (v) => v.running, startedAt - 50, 1_500 + BOUND_MS + 500);
      await requestDone(plain, sent.id);
      const loggedAt = await writeIn(w, s, "logMessage", { id: "msg_c" });
      const message = await shownAfter(fallback.shown.tmTalk, (v) => v.some((m) => m.id === "msg_c"), loggedAt, 1_500 + BOUND_MS + 500);
      const paced: Array<[string, number | undefined, number]> = [
        ["Workstation answering", answering === undefined ? undefined : answering - startedAt, 1_500],
        ["Workstation Talk", message, 1_500],
      ];
      over("c:within-poll · fallback views showing the change", paced.flatMap(([, ms]) => (ms === undefined ? [] : [ms])));
      for (const [what, ms, pace] of paced) {
        if (ms === undefined || ms >= pace + BOUND_MS) fail("c:within-poll", `${what} on a host with no crossing bus: ${ms ?? "never"} ms (bound ${pace + BOUND_MS})`);
      }
      if (paced.every(([, ms]) => ms !== undefined)) evidence.push(`c: with no crossing bus, ${paced.map(([what, ms]) => `${what} ${ms} ms`).join(", ")}`);
      // The in-process double still delivers what it hears, so a fast show alone doesn't prove the old
      // pace runs: with nothing written, each moved view still reads on its fallback timer.
      const kept = ["Workstation Talk"];
      await quiet(fallback.all, 300);
      const from = new Map(kept.map((name) => [name, fallback.reads[name]!().length]));
      await delay(6_000);
      const timed = kept.map((name) => [name, fallback.reads[name]!().length - from.get(name)!] as const);
      over("c:fallback-reads · reads per moved view over 6 s idle, no crossing bus", timed);
      const still = timed.filter(([, n]) => n === 0);
      if (still.length > 0) fail("c:fallback-reads", `${still.map(([name]) => name).join(", ")} made no read over 6 s idle with no crossing bus`);
      else evidence.push(`c: over 6 s idle, ${timed.map(([name, n]) => `${name} ${n}`).join(", ")} reads on the fallback pace`);
    }
  } finally {
    for (const close of closers) close();
    for (const h of hosts) await h.handle.close();
  }
  ctx.evidence(evidence.join(" · "));
}).run();
