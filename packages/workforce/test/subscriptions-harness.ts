// FIX-2534; screens, FIX-2537.
/**
 * A host for subscriptions on the real engine: the board host's
 * worker flows, a `follower` worker flow whose sessions subscribe (its
 * actions are the four routine verbs a worker's tools run, so a test calls them
 * as a model would, with no model), and a GitHub service flow that routes
 * events. Two workers run on it: `eng.follower`, and `eng.watcher`, another
 * worker of the same user. Two scripted generators sit on it too: `chat` uses
 * the routines mixin, `chat-plain` doesn't. The routines' providers are
 * the GitHub one, given to `hireWorkforce` as an app gives them.
 *
 * `route(event)` is what an ingestion does: it runs the service flow's routing
 * entry as the service, then each owner run it names, through the host
 * (`routeServiceEvent`), and waits for them and the messages they send.
 */
import { defineFlow, generator, handler, utility } from "@flow-state-dev/core";
import type { BlockContext, FlowInstance, SubscriptionEvent } from "@flow-state-dev/core/types";
import { routeServiceEvent } from "@flow-state-dev/engine/internal";
import { runAction } from "@flow-state-dev/engine";
import { type InboundTransportHost } from "@flow-state-dev/engine/host";
import { z } from "zod";
import { MESSAGE_RECEIVED_ENTRY } from "../src/messages/keys";
import { WORKER_MESSAGES_PATTERN } from "../src/messages/log-row";
import { workerMessagesResources } from "../src/messages/message-log";
import { messageReceivedEntry } from "../src/messages/message-received-entry";
import { workerTaskEntry } from "../src/conversation-board/task-entry";
import { filingTaskBoard, steerTurnEntry } from "../src";
import { waitExternally } from "@flow-state-dev/orchestration/task-board";
import {
  SUBSCRIPTION_CURSORS_PATTERN,
  SUBSCRIPTIONS_PATTERN,
  subscribe,
  subscriptionResources,
  type SubscriptionProvider,
  type SubscriptionScreens
} from "../src/subscriptions";
import { PULL_REQUEST_EVENT, type PullRequestFollower } from "@flow-state-dev/core/harness";
import { defineSubscriptionServiceFlow, internalServiceFlow, type InternalServiceFlow, type InternalTopics, type SubscriptionServiceOptions } from "../src/service-flows";
import { createRoutinesMixin } from "../src/routines";
import { workerRoutineVerbs } from "../src/routines/routines";
import type { WorkerManifest } from "../src/manifest";
import { workerConfigSchema } from "../src/worker-config";
import type { WorkerInstallation } from "../src/workers/installation";
import { boardWorkers, bootBoardHost, ORG, SCHEDULER_SECRET, type BoardHostOptions } from "./conversation-board-harness";
import { defaultParseScheduleId, parseNextFireAt, type ScheduleIndex, type ScheduleIndexEntry } from "@flow-state-dev/scheduled";
import type { ScheduleTicker } from "@flow-state-dev/engine/host";
import { SUBSCRIPTION_POLLS_PATTERN } from "../src/subscriptions/keys";
import { installationPolling, pollingOn } from "../src/subscriptions/poll";

/** Users whose read access to private threads a test has taken away. */
export const revoked = new Set<string>();

/** Threads a user can read: any public one, and a private one only alice, until her access is revoked. */
function readableBy(userId: string, thread: string): boolean {
  return !thread.includes("/private") || (userId === "alice" && !revoked.has(userId));
}

/**
 * What a polled provider has: the events it would return, by their own time,
 * and every poll it answered (who asked, for which thread, from when).
 */
export const pollTimeline: { events: SubscriptionEvent[]; calls: Array<{ userId: string; thread: string; since?: number; etags: boolean }>; incomplete?: boolean; overlapMs?: number; failWith?: string } = {
  events: [],
  calls: []
};

/** The GitHub provider the host is built with: read access by {@link readableBy}, the user's GitHub login `<user>-gh`, and a poll over {@link pollTimeline}. */
/** A read check a test holds open: while `held` is set, `canRead` says it was reached and waits on it. */
export const readCheck: { held?: Promise<void>; reached?: () => void } = {};

export const github: SubscriptionProvider = {
  provider: "github",
  async canRead(thread, ctx: BlockContext) {
    if (readCheck.held !== undefined) {
      readCheck.reached?.();
      await readCheck.held;
    }
    return readableBy((ctx.session.identity as { userId: string }).userId, thread);
  },
  self: (ctx: BlockContext) => `${(ctx.session.identity as { userId: string }).userId}-gh`,
  async poll(thread, cursor, ctx) {
    const userId = (ctx.session.identity as { userId: string }).userId;
    pollTimeline.calls.push({ userId, thread, ...(cursor.since === undefined ? {} : { since: cursor.since }), etags: cursor.etags !== undefined });
    if (pollTimeline.failWith !== undefined) throw new Error(pollTimeline.failWith);
    const now = Date.now();
    // A provider whose times are coarser than the mark reads back past it by `overlapMs`: repeats the fire must absorb.
    const from = cursor.since === undefined ? undefined : cursor.since - (pollTimeline.overlapMs ?? 0);
    const events = pollTimeline.events.filter((e) => e.threads.includes(thread) && e.at <= now && (from === undefined || e.at >= from));
    // The validator names what this thread holds up to now: unchanged answers `304`.
    const etag = `"${pollTimeline.events.filter((e) => e.threads.includes(thread) && e.at <= now).length}"`;
    if (cursor.etags?.thread === etag) return { unchanged: true };
    return { events, through: now, etags: { thread: etag }, ...(pollTimeline.incomplete === true ? { incomplete: true as const } : {}) };
  }
};

/** A schedule index in memory, as a store's would behave: claim advances each due schedule past `now`. */
function memoryScheduleIndex(): ScheduleIndex & { entries: Map<string, ScheduleIndexEntry> } {
  const entries = new Map<string, ScheduleIndexEntry>();
  const id = (r: { cell: string; key: string }) => `${r.cell}\n${r.key}`;
  return {
    entries,
    async upsert(entry) {
      entries.set(id(entry), { ...entry });
    },
    async ensure(entry) {
      if (!entries.has(id(entry))) entries.set(id(entry), { ...entry });
    },
    async remove(entry) {
      entries.delete(id(entry));
    },
    async claimDue(now, limit = 100) {
      const due = [...entries.values()].filter((r) => r.nextFireAt <= now).slice(0, limit);
      for (const entry of due) {
        // The clock reads `now` here: tests fake the date.
        const next = parseNextFireAt(entry.cron, entry.timezone);
        if (next !== null) entries.set(id(entry), { ...entry, nextFireAt: next });
      }
      return due;
    }
  };
}

/**
 * A coding session's follow of the pull request it opened, written as the GitHub package's
 * `followPullRequest` writes it: that package needs this one, so its follower can't be used here.
 * Its own tests hold the two to the same stored subscription (`packages/github/test/follow.test.ts`).
 */
const standInFollower = (installation: WorkerInstallation): PullRequestFollower =>
  Object.assign(
    async (ctx: BlockContext, pr: Parameters<PullRequestFollower>[1], run?: Parameters<PullRequestFollower>[2]) => {
      if (pr.state === "closed" || pr.state === "merged") return;
      const polling = pollingOn(installation);
      const outcome = await subscribe(
        ctx,
        [github],
        { provider: "github", thread: `github:${pr.owner}/${pr.name}#${pr.number}`, kinds: ["review", "comment", "check"], interest: `Reviews, comments and CI on pull request #${pr.number}, which this session opened.` },
        undefined,
        { hearsClose: true, closes: { event: PULL_REQUEST_EVENT, key: pr.key }, notAfterClose: true, ...(run?.taskId === undefined ? {} : { taskId: run.taskId }), ...(polling === undefined ? {} : { polling }) }
      );
      if ("refused" in outcome && !outcome.refused.startsWith("closed:")) throw new Error(outcome.refused);
    },
    { resources: { ...subscriptionResources, ...installationPolling(installation).resources } }
  );

const doorInput = z.object({ message: z.string() });

/** What a woken follower publishes on, by its session, and what each try came to: a relay of routines, with no model. */
type Relay = {
  readonly next: (sessionId: string, text: string) => Record<string, unknown> | undefined;
  readonly tried: Array<{ sessionId: string; outcome: unknown }>;
};

// FIX-2990.
/** What a follower that keeps the closes it hears did: each close it kept, by session, and each session a message ran a turn in. */
type CloseKeeper = {
  readonly kept: Array<{ sessionId: string; closes: { event: string; key: string; outcome?: string } }>;
  readonly turns: string[];
  /** Each keep fails, as a read GitHub can't answer does. */
  readonly throws?: true;
};

function followerFlow(installation: WorkerInstallation, hold: Promise<void> | undefined, isolated: boolean, internal: InternalServiceFlow | undefined, relay: Relay | undefined, followerOf?: (installation: WorkerInstallation) => PullRequestFollower, keeper?: CloseKeeper) {
  const tools = workerRoutineVerbs(installation);
  // A block in any flow publishing: the test's way onto `publishEvent` with no model. Its input is passed on as given.
  const publish =
    internal === undefined
      ? undefined
      : handler({ name: "follower-publish", inputSchema: z.unknown(), resources: internal.resources, execute: async (input, ctx) => internal.publishEvent(ctx, input) });
  // The same publish twice in one request: what a request repeated after a crash does.
  const publishTwice =
    internal === undefined
      ? undefined
      : handler({
          name: "follower-publish-twice",
          inputSchema: z.unknown(),
          resources: internal.resources,
          execute: async (input, ctx) => [await internal.publishEvent(ctx, input), await internal.publishEvent(ctx, input)]
        });
  const relayTurn =
    internal === undefined || relay === undefined
      ? undefined
      : handler({
          name: "follower-relay",
          inputSchema: z.object({ text: z.string() }).passthrough(),
          resources: internal.resources,
          execute: async (received, ctx) => {
            const next = relay.next(ctx.session.identity.id, received.text);
            if (next === undefined) return "";
            relay.tried.push({ sessionId: ctx.session.identity.id, outcome: await internal.publishEvent(ctx, next) });
            return "";
          }
        });
  // A message's turn that only counts itself, for a follower that keeps the closes it hears.
  const countedTurn =
    keeper === undefined
      ? undefined
      : handler({
          name: "follower-counted-turn",
          inputSchema: z.unknown(),
          execute: (_received, ctx) => {
            keeper.turns.push(ctx.session.identity.id);
            return "";
          }
        });
  // A worker's turn on a model: one with the routines mixin, one without.
  const chat = generator({ name: "follower-chat", model: "scripted/follower", prompt: "You keep routines for this user.", inputSchema: doorInput, uses: [createRoutinesMixin(installation), ...(internal === undefined ? [] : [internal.mixin])], user: (input) => input.message, itemVisibility: { client: true, history: true } });
  const chatPlain = generator({ name: "follower-chat-plain", model: "scripted/follower", prompt: "You keep routines for this user.", inputSchema: doorInput, user: (input) => input.message, itemVisibility: { client: true, history: true } });
  // A coding session's follower, as a host hands harness-manager one (FIX-2535 D2).
  const follower = (followerOf ?? standInFollower)(installation);
  // A task's turn: `[subscribe:<thread>]` subscribes the task's session to it, `[follow-pr:<n>]` follows
  // acme/api's PR #n as a coding session that opened it does, `[hold]` waits on the host's hold, then
  // `[fail]` fails the task.
  const door = handler({
    name: "follower-run",
    inputSchema: doorInput,
    resources: { ...subscriptionResources, ...follower.resources },
    execute: async (input, ctx) => {
      const asked = /\[subscribe:([^\]]+)\]/.exec(input.message);
      if (asked !== null) {
        const outcome = await subscribe(ctx as never, [github], { provider: "github", thread: asked[1]!, interest: "the task's PR" });
        if ("refused" in outcome) throw new Error(outcome.refused);
      }
      const opened = /\[follow-pr:(\d+)\]/.exec(input.message);
      if (opened !== null) {
        const number = Number(opened[1]);
        const url = `https://github.com/acme/api/pull/${number}`;
        // `[run-task:<id>]`: the run works that task, as harness-manager hands the follower a run's task.
        // `[run-task:own]`: the task this session works, as its state names it.
        const named = /\[run-task:([^\]]+)\]/.exec(input.message)?.[1];
        const runTask = named === "own" ? ((ctx.session.state as { taskId?: string }).taskId ?? undefined) : named;
        await follower(ctx as never, { host: "github.com", owner: "acme", name: "api", number, url, key: `github.com/acme/api/${number}`, state: "open" } as never, runTask === undefined ? undefined : { taskId: runTask });
      }
      if (input.message.includes("[hold]")) await hold;
      // `[wait-pr]`: the task's turn ends waiting on a pull request, as a coding run's does.
      if (input.message.includes("[wait-pr]")) {
        const board = await filingTaskBoard(ctx as never);
        const waited = await waitExternally(ctx as never, board!.tasks, { prompt: "Waiting for its pull request.", events: [{ event: "pull-request", key: "github.com/acme/api/413" }] });
        if (!waited.ok) throw new Error(waited.reason);
      }
      if (input.message.includes("[fail]")) throw new Error("the task failed");
      return "ok";
    }
  });
  return defineFlow({
    kind: "follower",
    ...(isolated ? { isolateUserState: true } : {}),
    configSchema: workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources, ...workerMessagesResources, ...subscriptionResources },
    actions: {
      respond: { inputSchema: doorInput, block: door, userMessage: (i: { message: string }) => i.message },
      // Not doors: `respond` is the flow's one door; these are a test's way onto a model turn.
      chat: { inputSchema: doorInput, block: chat },
      chatPlain: { inputSchema: doorInput, block: chatPlain },
      ...(publish === undefined ? {} : { publish: { inputSchema: z.unknown(), block: publish } }),
      ...(publishTwice === undefined ? {} : { publishTwice: { inputSchema: z.unknown(), block: publishTwice } }),
      ...Object.fromEntries([tools.listRoutines, tools.saveRoutine, tools.pauseRoutine, tools.deleteRoutine].map((block) => [block.name, { inputSchema: block.inputSchema, block }]))
    },
    // No turn: a message lands as its items and nothing runs, so no model is asked. With a relay, the turn passes it on.
    internal: {
      actions: {
        [MESSAGE_RECEIVED_ENTRY]: messageReceivedEntry({
          installation,
          flowKind: "follower",
          ...(relayTurn === undefined ? {} : { turn: relayTurn }),
          ...(countedTurn === undefined ? {} : { turn: countedTurn }),
          ...(keeper === undefined ? {} : {
                onClosed: {
                  run: async (ctx, closes) => {
                    if (keeper.throws === true) throw new Error("GitHub couldn't be asked");
                    keeper.kept.push({ sessionId: ctx.session.identity.id, closes });
                  }
                }
              })
        }),
        onTaskSteered: steerTurnEntry({ name: "follower-steer-turn", turn: door })
      }
    },
    task: { actions: { onTaskReceived: workerTaskEntry({ name: "follower-task", turn: door }) } }
  });
}

export type SubscriptionsHostOptions = BoardHostOptions & {
  /** The service flow's options beside the provider and the installation. */
  service?: Partial<Omit<SubscriptionServiceOptions, "provider" | "installation" | "kind">>;
  /** What a `[hold]` task turn waits on. */
  hold?: Promise<void>;
  /** Polling: an in-memory schedule index, given to `hireWorkforce` as `routines.poll`, the scheduled dispatch endpoint, and `tick`. */
  poll?: { everyMinutes?: number };
  /** The app's own screens on the GitHub provider: its custom functions and its interest model. */
  screens?: SubscriptionScreens;
  /** The GitHub provider's check on what it delivers. */
  outsideText?: SubscriptionProvider["outsideText"];
  /** Whom the GitHub provider's user trusts. Default: it can't say, so every delivery is outside text. */
  trusts?: SubscriptionProvider["trusts"];
  /** The coding session's pull-request follower, built on the installation; default {@link standInFollower}. */
  follower?: (installation: WorkerInstallation) => PullRequestFollower;
  /** The follower keeps each close it hears and counts each turn a message runs (the host's `closesKept`, `messageTurns`); `"throws"` keeps none, failing each. */
  keepsCloses?: true | "throws";
  /** The follower flow isolates its users' state (`isolateUserState`). */
  isolatedFollower?: boolean;
  /** The service flow itself, in place of the one built from `service` (GitHub's own flow); its kind must be `github-service`. */
  serviceFlow?: (installation: WorkerInstallation) => FlowInstance;
  // FIX-2630.
  /**
   * Internal events: the declared topics; the internal service flow is `internal-service`, its provider beside GitHub's,
   * and a follower's `publish` action publishes. With `relay`, a follower a message wakes publishes what it answers for its session,
   * and the host's `relayed` lists each try.
   */
  internal?: { readonly topics: InternalTopics; readonly relay?: Relay["next"]; readonly screens?: SubscriptionScreens; readonly maxOwnerRuns?: number };
};

/** A board host with followers and a GitHub service flow. */
export function bootSubscriptionsHost(options: SubscriptionsHostOptions = {}) {
  let host: InboundTransportHost | undefined;
  const index = options.poll === undefined ? undefined : memoryScheduleIndex();
  const poll = index === undefined ? undefined : { index, ...(options.poll?.everyMinutes === undefined ? {} : { everyMinutes: options.poll.everyMinutes }) };
  const provider: SubscriptionProvider =
    options.screens === undefined && options.outsideText === undefined && options.trusts === undefined
      ? github
      : {
          ...github,
          ...(options.screens === undefined ? {} : { screens: options.screens }),
          ...(options.outsideText === undefined ? {} : { outsideText: options.outsideText }),
          ...(options.trusts === undefined ? {} : { trusts: options.trusts })
        };
  // The providers `hireWorkforce` is given; the internal one joins once the installation exists, before the hire reads it.
  const providers: SubscriptionProvider[] = [provider];
  const relay: Relay | undefined = options.internal?.relay === undefined ? undefined : { next: options.internal.relay, tried: [] };
  const keeper: CloseKeeper | undefined = options.keepsCloses === undefined ? undefined : { kept: [], turns: [], ...(options.keepsCloses === "throws" ? { throws: true } : {}) };
  let internal: InternalServiceFlow | undefined;
  const internalOf = (installation: WorkerInstallation) => {
    if (options.internal === undefined) return undefined;
    if (internal === undefined) {
      const { topics, screens, maxOwnerRuns } = options.internal;
      internal = internalServiceFlow({ installation, topics, ...(screens === undefined ? {} : { screens }), ...(maxOwnerRuns === undefined ? {} : { maxOwnerRuns }) });
      providers.push(internal.provider);
    }
    return internal;
  };
  const standard: WorkerManifest[] = [
    ...boardWorkers({ lead: { delegates: ["eng.tasker", "eng.follower"] } }),
    { id: "eng.follower", declared: { flow: "follower", description: "Follows threads." }, body: "", skills: [] },
    { id: "eng.watcher", declared: { flow: "follower", description: "Watches threads." }, body: "", skills: [] },
    ...(options.standard ?? [])
  ];
  // The app's own schedule tick, which a test beats by hand.
  let ticker: ScheduleTicker | undefined;
  const board = bootBoardHost({
    ...options,
    scheduler: { start: (t) => ((ticker = t), { stop: async () => undefined }) },
    hire: { ...options.hire, routines: { providers, ...(poll === undefined ? {} : { poll }), ...options.hire?.routines } },
    standard,
    // A coordinator's conversation keeps event routines too (its routine actions).
    coordinatorRoutines: options.coordinatorRoutines ?? true,
    flows: (installation) => ({ follower: { flow: followerFlow(installation, options.hold, options.isolatedFollower === true, internalOf(installation), relay, options.follower, keeper), roles: ["contributor"] }, ...(options.flows?.(installation) ?? {}) }),
    plainFlowsOf: (installation): Record<string, FlowInstance> => ({
      ...(options.plainFlowsOf?.(installation) ?? {}),
      ...(internalOf(installation) === undefined ? {} : { "internal-service": internalOf(installation)!.flow }),
      "github-service":
        options.serviceFlow?.(installation) ??
        defineSubscriptionServiceFlow({
          kind: "github-service",
          provider,
          installation,
          trustedBots: ["codex"],
          ...(poll === undefined ? {} : { poll: true }),
          ...(options.service ?? {})
        })
    }),
    adapters: [
      { source: "subscriptions-test", createBindings: (h: InboundTransportHost) => ((host = h), {}) },
      ...(options.adapters ?? [])
    ]
  });

  /** Every dispatch a tick made: the schedule's user and key, the time it fired for, and the endpoint's status. */
  const fires: Array<{ userId: string; key: string; at: number; status: number }> = [];

  /** One beat of the shared tick at the current (faked) time: claim the due polls, dispatch each, wait for what they started. */
  const tick = async () => {
    if (index === undefined) throw new Error("tick: this host doesn't poll");
    const previous = process.env.CRON_SECRET;
    process.env.CRON_SECRET = SCHEDULER_SECRET;
    try {
      const report = await ticker!.tick();
      for (const fire of report.dispatched) {
        if (fire.flowKind !== "github-service") continue;
        const id = defaultParseScheduleId(fire.scheduleId)!;
        fires.push({ userId: id.userId, key: id.collectionKey, at: fire.nominalFireTime, status: fire.status });
      }
    } finally {
      if (previous === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = previous;
    }
    await board.settled();
  };

  /** `userId`'s poll schedules, from the store. */
  const pollSchedules = async (userId: string) => {
    const runtime = await board.state.getRuntime();
    const entries = await runtime.stores.resourceState.getByPrefix("user", `${userId}:~org:${ORG}`, SUBSCRIPTION_POLLS_PATTERN.replace("*", ""));
    return Object.values(entries).map((value) => value.state as Record<string, any>);
  };

  const hostOf = async () => {
    await board.router();
    return host!;
  };

  /** A follower conversation for `userId`, run by `worker`. */
  const follower = async (userId: string, worker = "eng.follower") => {
    const created = await board.create(userId, "follower", { state: { workerId: worker } });
    if (created.status !== 201 && created.status !== 200) throw new Error(`creating a follower failed (${created.status}): ${JSON.stringify(created.body)}`);
    return created.body.session!.id;
  };

  /** A follower conversation for `userId` under `tenantId`, created over HTTP with the tenant header; with `sessionId` as its id when given. */
  const followerInTenant = async (userId: string, tenantId: string, sessionId?: string) => {
    const request = new Request("http://localhost/api/flows/follower/sessions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-user": userId, "x-tenant-id": tenantId },
      body: JSON.stringify({ userId, ...(sessionId === undefined ? {} : { sessionId }), state: { workerId: "eng.follower" } })
    });
    const res = await (await board.router()).POST(request, { params: { path: ["follower", "sessions"] } });
    const body = (await res.json()) as { session?: { id: string } };
    if (body.session === undefined) throw new Error(`creating a tenant's follower failed (${res.status}): ${JSON.stringify(body)}`);
    return body.session.id;
  };

  /** A routine tool's answer, as the subscription it wrote: its id, or why it was refused. */
  const asSubscription = (output: unknown): { id: string } | { refused: string } => {
    const answer = output as { ok: true; routine: { id: string } } | { ok: false; error: string };
    return answer.ok ? { id: answer.routine.id.replace(/^event:/, "") } : { refused: answer.error };
  };

  /** Save an event routine as `userId` in `sessionId`, as a model would; under `tenantId` when given; on `flow` (a follower's by default). */
  const subscribe = async (userId: string, sessionId: string, input: Record<string, unknown>, tenantId?: string, flow = "follower") => {
    const tool = { trigger: { event: { provider: "github", interest: "what happens on it", ...input } } };
    if (tenantId === undefined) return asSubscription((await board.act(userId, sessionId, "saveRoutine", tool, flow)).output);
    const runtime = await board.state.getRuntime();
    const ran = (await runAction({
      flow: board.instances.follower!,
      actionName: "saveRoutine",
      input: tool,
      userId,
      orgId: ORG,
      tenantId,
      sessionId,
      stores: runtime.stores,
      runtimeConfig: { ...runtime.runtimeConfig }
    })) as { output?: unknown };
    return asSubscription(ran.output);
  };

  /** Delete an event routine as `userId` in `sessionId`, by its subscription id. */
  const unsubscribe = async (userId: string, sessionId: string, id: string) => {
    const answer = (await board.act(userId, sessionId, "deleteRoutine", { id: `event:${id}` }, "follower")).output as { ok: true } | { ok: false; error: string };
    return answer.ok ? { ended: id } : { refused: answer.error };
  };

  /** Route one event as an ingestion would, and wait for everything it started. */
  const route = async (event: SubscriptionEvent) => {
    const routed = await routeServiceEvent(await hostOf(), {
      flowKind: "github-service",
      entry: "routeSubscriptionEvent",
      input: event,
      principal: { userId: "service:github", orgId: ORG }
    });
    if (routed.error !== undefined) throw new Error(`routing failed: ${JSON.stringify(routed.error)}`);
    await Promise.all(routed.ownerRuns.map((run) => run.finished));
    await board.settled();
    return routed;
  };

  /**
   * Route one event and wait only for its owner runs, not for the host to
   * settle: a test that holds another delivery's dispatch runs this beside it.
   */
  const routeBeside = async (event: SubscriptionEvent) => {
    const routed = await routeServiceEvent(await hostOf(), {
      flowKind: "github-service",
      entry: "routeSubscriptionEvent",
      input: event,
      principal: { userId: "service:github", orgId: ORG }
    });
    if (routed.error !== undefined) throw new Error(`routing failed: ${JSON.stringify(routed.error)}`);
    return Promise.all(routed.ownerRuns.map(async (run) => (await run.finished!).output as { act: string }));
  };

  /**
   * Hold the first `actionName` dispatch the host records until `release`:
   * `reached` resolves once a delivery waits there, its slot taken.
   * `release({ lose: true })` loses it, as a store that went down would.
   */
  const holdFirstDispatch = async (actionName: string) => {
    const store = (await board.state.getRuntime()).stores.request;
    const set = store.set.bind(store);
    let held = false;
    let reach!: () => void;
    let release!: (lose: boolean) => void;
    const reached = new Promise<void>((resolve) => (reach = resolve));
    const released = new Promise<boolean>((resolve) => (release = resolve));
    store.set = (async (id: string, record: { actionName?: string }, ...rest: unknown[]) => {
      if (!held && record.actionName === actionName) {
        held = true;
        reach();
        if (await released) throw new Error(`the store is down: request ${id} was not recorded`);
      }
      return (set as (...args: unknown[]) => Promise<unknown>)(id, record, ...rest);
    }) as typeof store.set;
    return {
      reached,
      release: (how: { lose?: boolean } = {}) => {
        store.set = set as typeof store.set;
        release(how.lose === true);
      }
    };
  };

  /**
   * Fail the first write of a service message's take (`takenBy`): the
   * recipient's request was accepted and then failed before taking it.
   */
  const failFirstTake = async () => {
    const store = (await board.state.getRuntime()).stores.resourceState;
    const set = store.set.bind(store);
    const prefix = WORKER_MESSAGES_PATTERN.replace("*", "");
    let failed = 0;
    store.set = (async (scopeType, scopeId, key, state, expected) => {
      const row = state as { takenBy?: unknown; from?: unknown };
      if (failed === 0 && key.startsWith(prefix) && row.takenBy !== undefined && String(row.from).startsWith("service:")) {
        failed += 1;
        throw new Error("the store is down: the take was not written");
      }
      return set(scopeType, scopeId, key, state, expected);
    }) as typeof store.set;
    return {
      failed: () => failed,
      restore: () => {
        store.set = set as typeof store.set;
      }
    };
  };

  // FIX-2630.
  /** Publish as `userId` from `sessionId`, under `tenantId` when given, and wait for what it started: its answer, `{ published }` or `{ refused }`. */
  const publish = async (userId: string, sessionId: string, input: Record<string, unknown>, tenantId?: string) => {
    const runtime = await board.state.getRuntime();
    const ran =
      tenantId === undefined
        ? await board.act(userId, sessionId, "publish", input, "follower")
        : ((await runAction({
            flow: board.instances.follower!,
            actionName: "publish",
            input,
            userId,
            orgId: ORG,
            tenantId,
            sessionId,
            stores: runtime.stores,
            runtimeConfig: { ...runtime.runtimeConfig }
          })) as { output?: unknown });
    const output = ran.output as { published: string } | { refused: string };
    await board.settled();
    return output;
  };

  /** The service's messages that landed in `sessionId`, as the model reads them. */
  const heard = async (sessionId: string) => (await board.messages(sessionId)).filter((m) => m.text.startsWith("From service:")).map((m) => m.text);

  /** The lines `sessionId`'s conversation shows about outside text that was flagged or couldn't be checked. */
  const outsideNotices = async (sessionId: string) => {
    const requests = await (await board.state.getRuntime()).stores.request.list({ sessionId, withItems: true });
    const items = requests.flatMap((request) => (request as unknown as { items?: Array<Record<string, any>> }).items ?? []);
    return items.filter((item) => item.type === "data" && item.dataType === utility.OUTSIDE_TEXT_NOTICE).map((item) => item.value as utility.OutsideTextNotice);
  };

  /** `userId`'s subscription entries, from the store. */
  const subscriptionRows = async (userId: string) => {
    const runtime = await board.state.getRuntime();
    const prefix = SUBSCRIPTIONS_PATTERN.replace("*", "");
    const entries = await runtime.stores.resourceState.getByPrefix("user", `${userId}:~org:${ORG}`, prefix);
    return Object.values(entries).map((value) => value.state as Record<string, any>);
  };

  /** One subscription's cursor row, from the store. */
  const cursorOf = async (userId: string, id: string) => {
    const runtime = await board.state.getRuntime();
    const row = await runtime.stores.resourceState.get("user", `${userId}:~org:${ORG}`, `${SUBSCRIPTION_CURSORS_PATTERN.replace("*", "")}${id}`);
    return row?.state as Record<string, any>;
  };

  /** `userId`'s message log rows from the service, from the store. */
  const serviceRows = async (userId: string) => {
    const runtime = await board.state.getRuntime();
    const entries = await runtime.stores.resourceState.getByPrefix("user", `${userId}:~org:${ORG}`, WORKER_MESSAGES_PATTERN.replace("*", ""));
    return Object.values(entries)
      .map((value) => value.state as Record<string, any>)
      .filter((row) => typeof row.from === "string" && row.from.startsWith("service:"));
  };

  return {
    ...board,
    hostOf,
    follower,
    followerInTenant,
    subscribe,
    unsubscribe,
    route,
    routeBeside,
    publish,
    relayed: relay?.tried ?? [],
    closesKept: keeper?.kept ?? [],
    messageTurns: keeper?.turns ?? [],
    holdFirstDispatch,
    failFirstTake,
    heard,
    outsideNotices,
    subscriptionRows,
    cursorOf,
    serviceRows,
    index,
    tick,
    fires,
    pollSchedules
  };
}

export type SubscriptionsHost = ReturnType<typeof bootSubscriptionsHost>;

let seq = 0;

/** A review on `acme/api#412` by a member, unless `fields` says otherwise. */
export function event(fields: Partial<SubscriptionEvent> = {}): SubscriptionEvent {
  seq += 1;
  return {
    provider: "github",
    threads: ["github:acme/api", "github:acme/api#412"],
    kind: "review",
    object: { id: `review-${seq}`, version: 1 },
    sender: { id: "octocat", name: "The Octocat", role: "member" },
    audience: "public",
    title: "Review on #412",
    text: "One nit on the error path.",
    labels: [],
    url: "https://github.com/acme/api/pull/412",
    received: Date.now(),
    at: Date.now(),
    deliveryId: `delivery-${seq}`,
    ...fields
  };
}
