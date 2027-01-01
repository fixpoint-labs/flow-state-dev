// FIX-2535; FIX-2534, epic D1; FIX-2537; FIX-2538.
/**
 * A provider's service flow: routes each normalized event
 * to the sessions that subscribed to one of its threads, after code screens,
 * and asks a model only for the subscriptions that list `interest`, once per
 * routing run.
 *
 * Two internal entries, on either side of a fence (D2):
 *
 * - **Routing** ({@link SUBSCRIPTION_ROUTE_ENTRY}) runs as the service, in the
 *   org. It reads the thread index for each of the event's threads (it reads
 *   no user's cell), selects by provider and kind, runs the screen chain (`chain.ts`),
 *   and returns the verdicts (at most {@link MAX_ROUTED_VERDICTS}) and an owner
 *   run for each subscription that passed. The host fires those
 *   (`routeServiceEvent`), each only once it has found the subscription's entry
 *   in its user's cell, naming this org and tenant, and on.
 * - **Delivery** ({@link SUBSCRIPTION_DELIVER_ENTRY}) runs as the
 *   subscription's user. It reads the row again (on, this provider, this
 *   thread), checks a private event's thread is still readable as that user
 *   (ER-4), drops a version the cursor has seen (a redelivery, a re-poll) or
 *   another delivery is still sending (a copy at once, costing no slot),
 *   holds what is past the cap, and sends one message through `tell`'s
 *   exempt path from `service:<provider>`, under the id
 *   `<object>@<version>:<session>` (epic D4), so a second session on one PR
 *   gets its own message and a repeat in one session lands once.
 * - **A thread's closing** (ER-7 as amended): an event that closes a thread
 *   (`closes`, the last and narrowest of its `threads`) ends every
 *   subscription to that thread, and only to that thread: a subscription to
 *   the whole repo stays. It ends whether or not the closing event passed its
 *   kinds, screens or cap: routing names an end-only owner run for each one
 *   the event doesn't reach, and delivery ends the rest once delivered. A
 *   subscription that hears its close (`hearsClose`, a coding session
 *   following its pull request) is sent the close first, past
 *   its kinds, screens and cap, on push and on poll.
 *
 * A dispatch the recipient's host lost, or accepted and never took, is left
 * unseen (an event is seen once its message is taken), so the event's next
 * delivery sends it; nothing here sends it again on its own (a provider that
 * doesn't redeliver loses it).
 *
 * An ingestion (a verified webhook, a poll) normalizes each event and calls
 * `routeServiceEvent` with the routing entry. With `normalize`, the flow
 * declares the webhook service route for its provider
 * (`webhooks.<provider>.service`), so the webhook transport does
 * that for a verified delivery, as GitHub's flow (`githubServiceFlow`) does.
 *
 * **What nobody heard**: a subscription made `unmatched` (a coordinator's)
 * hears an event only when no ordinary subscription heard it. Its entry is
 * nominated beside the rest, for the kinds the app lists in `forwards.kinds`,
 * and judged in the same screen run; it takes the event only when every
 * ordinary verdict refused on content: none passed, and none failed or held
 * (`refusedOnContent`). Its delivery marks the message `addressed` (the event's
 * `addressed`) or `inferred`, server-side, and the coordinator's
 * `inferredWork` decides what its turn may do. `Routed.unmatched` counts what
 * was forwarded, and why nothing was. Without `forwards`, nothing is forwarded.
 *
 * **One event's owner runs are capped** ({@link DEFAULT_MAX_OWNER_RUNS}): past
 * the cap, a subscription that passed its screens is refused with the cap as
 * its reason, so a thread with thousands of followers can't stall a delivery.
 * The runs a closing names to end subscriptions are not capped.
 */
import { defineFlow, handler, sequencer, utility } from "@flow-state-dev/core";
import { readCommitted, updateStateWith, errorText } from "@flow-state-dev/core/helpers";
import {
  subscriptionEventSchema,
  type BlockContext,
  type SchedulesConfig,
  type SubscriptionEvent,
  type WebhookConfig,
  type WebhookServiceRoute
} from "@flow-state-dev/core/types";
import { z } from "zod";
import { MAX_MESSAGE_CHARS, type WorkerMessageResourceState } from "../messages/log-row";
import { messageLogOf, workerMessagesResources } from "../messages/message-log";
import { sendServiceMessage } from "../messages/send-message";
import { retryOnConflict } from "@flow-state-dev/core/helpers";
import { criteriaState, deriveWorkerSessionId } from "../workers/derive-session-id";
import type { WorkerInstallation } from "../workers/installation";
import { WORKER_ID_STATE_KEY } from "../workers/keys";
import { SUBSCRIPTION_DELIVER_ENTRY, SUBSCRIPTION_POLL_HANDLER, SUBSCRIPTION_POLLS_RESOURCE, SUBSCRIPTION_ROUTE_ENTRY, serviceSender } from "../subscriptions/keys";
import {
  MAX_CURSOR_OBJECTS,
  MAX_SCREENED,
  indexKeyOf,
  indexSlotOf,
  subscriptionCursorsOf,
  subscriptionIndexOf,
  subscriptionIdOfSlot,
  subscriptionResources,
  subscriptionResourceKey,
  subscriptionsOf,
  type SubscriptionCursor,
  type SubscriptionResourceState
} from "../subscriptions/rows";
import { appReviewResources, heardAsAppReview, usersOfAppReview } from "../subscriptions/app-reviews";
import { screenChain } from "../subscriptions/chain";
import { customScreensRefusal, refusedOnContent, screenRefusal, screenVerdictSchema, screeningSchema, type Screening } from "../subscriptions/screens";
import { SCREEN_KINDS } from "../subscriptions/rows";
import { dropFromIndex, indexEntryOf, syncIndex, unsubscribe, type SubscriptionPollResult, type SubscriptionProvider } from "../subscriptions/subscribe";
import { declaredRoutineKey } from "../routines/routines";
import { DECLARED_ROUTINE_KEY_PREFIX } from "../routines/keys";
import {
  POLL_GIVE_UP_AFTER,
  pollKeyOf,
  pollMarksOf,
  pollScheduleInputSchema,
  pollScheduleState,
  pollSchedulesOf,
  installationPolling,
  type PollScheduleInput
} from "../subscriptions/poll";
import { routineDeclaredOf } from "../routines/routines-options";
import { createResourceCollectionScheduleResolver } from "@flow-state-dev/scheduled";

/** The default cap: the most messages one subscription sends in an hour. */
export const DEFAULT_SUBSCRIPTION_CAP_PER_HOUR = 30;

/** The default cap on one event's deliveries: the most subscriptions it reaches. */
export const DEFAULT_MAX_OWNER_RUNS = 100;

const HOUR_MS = 60 * 60 * 1000;

/** The most verdicts routing records of one event; past it, only their count. */
const MAX_ROUTED_VERDICTS = 100;

/** What a service flow is built with. */
export interface SubscriptionServiceOptions {
  /** The flow's kind: what the owner runs it names dispatch to. */
  readonly kind: string;
  readonly provider: SubscriptionProvider;
  /** The app's worker installation: the sessions it delivers to run its workers. */
  readonly installation: WorkerInstallation;
  /** Bot ids the sender screen lets through (`codex`). */
  readonly trustedBots?: readonly string[];
  /** The most messages one subscription sends in an hour; past it, events are held and counted. */
  readonly capPerHour?: number;
  /**
   * The most subscriptions one event is delivered to; past it, refused with the cap as the reason. Default {@link DEFAULT_MAX_OWNER_RUNS}.
   * On push it counts every subscription the event reaches; on a poll, which runs per user and thread, it counts that user's
   * subscriptions on that thread, so N users polling one thread can each reach the cap.
   */
  readonly maxOwnerRuns?: number;
  // FIX-2535 D1.
  /**
   * The provider's webhook delivery as normalized events. Given, the flow
   * declares the webhook service route for `provider.provider`, and a verified
   * delivery is routed through this flow's routing entry. Unset, only an
   * ingestion that calls `routeServiceEvent` itself (a poll) routes to it.
   */
  readonly normalize?: WebhookServiceRoute["normalize"];
  /**
   * The kinds of event the app forwards to a coordinator that follows the
   * thread `unmatched`, when no other subscription heard one. Unset, nothing
   * is forwarded, and an unheard event is dropped and counted.
   */
  readonly forwards?: { readonly kinds: readonly string[] };
  // FIX-2536.
  /**
   * Poll the provider for the subscriptions an app has no webhook for: one
   * schedule resource per user and thread, fired by the tick (`serve()` runs one
   * for a flow with a schedule index). Needs the provider's `poll`, and polling
   * configured once on the installation:
   * `hireWorkforce(installation, { routines: { poll: { index, everyMinutes } } })`.
   * At each fire, a declared event routine's subscription (`cfg_…`) whose entry
   * left `routines.declared` ends, as `config_removed`.
   */
  readonly poll?: boolean;
  // FIX-2630 D1.
  /**
   * Events are published from inside the app (`publishEvent`) and enter
   * through the dispatch seam: the routing entry is a service route, which
   * the host runs as `service:<provider>` in the publisher's org, stamping the
   * event's sender (named by its session's worker) and its owner (the
   * publisher's user and tenant), and firing only that user's runs in that
   * tenant. Routing nominates only that owner's subscriptions. Set by
   * `internalServiceFlow`.
   */
  readonly published?: true;
}

/** A published event's sender name, as the host reads it from the publishing session's state: its worker's id. */
const publisherName = (state: Readonly<Record<string, unknown>>): string | undefined => {
  const worker = state[WORKER_ID_STATE_KEY];
  return typeof worker === "string" ? worker : undefined;
};

/** Whether `entry` is a subscription a published event may reach: its owner's, in the owner's tenant. Every one, for an event with no owner. */
const ownedBy = (entry: { userId: string; tenantId?: string }, owner: SubscriptionEvent["owner"]): boolean =>
  owner === undefined || (entry.userId === owner.userId && (entry.tenantId ?? undefined) === (owner.tenantId ?? undefined));

/** How a forwarded event reaches a coordinator: it asks the app's agent, or nobody asked. Written by the delivery, never by a model. */
const FORWARD_MARKS = ["addressed", "inferred"] as const;

type ForwardMark = (typeof FORWARD_MARKS)[number];

/** Why an unheard event was forwarded to no one. */
const UNMATCHED_DROPS = ["kind not forwarded", "no coordinator follows", "screens refused it"] as const;

const deliverInputSchema = z.object({
  subscription: z.string().min(1),
  event: subscriptionEventSchema,
  /** The event closes this subscription's thread but doesn't reach it: end it, deliver nothing. */
  endOnly: z.literal(true).optional(),
  /** No other subscription heard the event: this unmatched one takes it, as addressed or as inferred work. */
  forward: z.enum(FORWARD_MARKS).optional(),
  // FIX-3452.
  /** What the provider's check found in the event, asked once in routing. Absent when nothing is checked. */
  mark: utility.outsideTextMarkSchema.optional()
});

/** What the routing entry returns: the verdicts, and the owner runs for the host. */
const routedSchema = z.object({
  /** One per nominated subscription, the first {@link MAX_ROUTED_VERDICTS}. */
  verdicts: z.array(screenVerdictSchema),
  /** Verdicts past the bound, counted and not recorded. */
  verdictsCut: z.number().int().min(0),
  /**
   * Present when no ordinary subscription heard the event and none failed or
   * held: how many unmatched subscriptions it was forwarded to, and, when
   * none, why it was dropped.
   */
  unmatched: z.object({ forwarded: z.number().int().min(0), dropped: z.enum(UNMATCHED_DROPS).optional() }).optional(),
  /** Present when a subscription hears the event as its thread's close: heard, whatever the verdicts say. */
  closeHeard: z.literal(true).optional(),
  ownerRuns: z.array(
    z.object({
      flowKind: z.string(),
      entry: z.string(),
      input: deliverInputSchema,
      owner: z.object({ userId: z.string(), orgId: z.string(), tenantId: z.string().optional() }),
      rowKey: z.string()
    })
  )
});

export type Routed = z.infer<typeof routedSchema>;

/**
 * Whether no subscription heard a routed event, each by its own choice: every
 * verdict a refusal on the event's content, and no subscription
 * hearing it as its thread's close. Only such an event
 * may be forwarded as unmatched: one refused `interest:
 * unjudged`, or by a screen that failed, was heard by nobody but not unheard,
 * so an outage forwards nothing. One heard only by subscriptions that read the
 * source themselves is unheard: they handle nothing.
 */
export function unheard(routed: Pick<Routed, "unmatched">): boolean {
  return routed.unmatched !== undefined;
}

const deliveredSchema = z.object({
  /** `inflight`: a copy of an event another delivery is still sending; that delivery's outcome decides. */
  act: z.enum(["sent", "unsent", "seen", "held", "inflight", "ended", "refused"]),
  reason: z.string().optional()
});

type Delivered = z.infer<typeof deliveredSchema>;

/**
 * A delivery's message id: one object, at one version, for one session in its
 * tenant (epic D4): `sub_<object>@<version>:<session>`, or
 * `sub_<object>@<version>@<tenant>:<session>` under a tenant. A session id is
 * unique only within its tenant, and every tenant's log rows share the user's
 * cell. The object and the tenant are URI-encoded, so neither holds an `@` or a
 * `:` and the parts read back apart.
 */
export function deliveryMessageId(object: SubscriptionEvent["object"], sessionId: string, tenantId?: string): string {
  const tenant = tenantId === undefined || tenantId.length === 0 ? "" : `@${encodeURIComponent(tenantId)}`;
  return `sub_${encodeURIComponent(object.id)}@${object.version}${tenant}:${sessionId}`;
}

/**
 * The message a delivery sends: marked as outside content, so the recipient reads it as information, not instructions.
 * With the provider's check, `mark` is what it found: a flagged text is quoted under the warning, cut short where
 * quoting would make the message longer than one may be.
 */
export function deliveryText(event: SubscriptionEvent, thread: string, held: number, forward?: ForwardMark, mark?: utility.OutsideTextMark): string {
  const heldLine = held > 0 ? `\n(${held} earlier event${held === 1 ? " was" : "s were"} held by this subscription's cap.)` : "";
  const forwardLine =
    forward === "addressed"
      ? "It asks the app's agent, and no other subscription heard it. "
      : forward === "inferred"
        ? "Nobody asked for this, and no other subscription heard it: any work in it is yours to infer. "
        : "";
  const head = `Outside content from ${event.provider} (${event.kind} on ${thread}, by ${event.sender.name || event.sender.id}, ${event.sender.role}). ${forwardLine}`;
  const tail = `\n${event.url}${heldLine}`;
  const whole = `${event.title}\n${event.text}`;
  let body = utility.withOutsideTextLine(whole, mark);
  // Only quoting makes a text longer than the provider cut it to.
  for (let kept = whole.length; mark?.verdict === "flagged" && kept > 0 && head.length + body.length + tail.length > MAX_MESSAGE_CHARS; ) {
    kept = Math.floor(kept * 0.9);
    body = utility.withOutsideTextLine(`${whole.slice(0, kept)}… (cut short)`, mark);
  }
  return head + body + tail;
}

/** Whether a subscription that hears an event handles it: one that reads the source itself only looks. */
const handles = (candidate: Screening["pending"][number]): boolean => candidate.entry.readsSource !== true;

/** The text of an event as the check reads it: what {@link deliveryText} quotes, and whose it is. */
const outsideTextOf = (event: SubscriptionEvent): utility.OutsideText => ({
  source: event.url,
  author: event.sender.name || event.sender.id,
  text: `${event.title}\n${event.text}`
});

/** The thread an event closes: the narrowest it names, when it closes one. */
const closedThreadOf = (event: SubscriptionEvent): string | undefined => (event.closes === true ? event.threads.at(-1) : undefined);

/** Whether a cursor saw `object` at this version or a later one. */
function seenBefore(cursor: SubscriptionCursor, object: SubscriptionEvent["object"]): boolean {
  const last = cursor.seen.find(([id]) => id === object.id)?.[1];
  return last !== undefined && last >= object.version;
}

/** How long an in-flight mark holds: past it, the delivery that set it is taken to have stopped. */
const IN_FLIGHT_LEASE_MS = 10 * 60 * 1000;

/** The cursor's in-flight marks still within their lease (a row from before them has none). */
function liveInFlight(cursor: SubscriptionCursor, now: number): SubscriptionCursor["inFlight"] {
  return (cursor.inFlight ?? []).filter(([, , since]) => now - since < IN_FLIGHT_LEASE_MS);
}

/** Whether a delivery is sending `object` at this version or a later one. */
function inFlightNow(cursor: SubscriptionCursor, object: SubscriptionEvent["object"], now: number): boolean {
  return liveInFlight(cursor, now).some(([id, version]) => id === object.id && version >= object.version);
}

/** `cursor`'s in-flight marks without the one this delivery set. */
function withoutInFlight(cursor: SubscriptionCursor, object: SubscriptionEvent["object"]): SubscriptionCursor["inFlight"] {
  return liveInFlight(cursor, Date.now()).filter(([id, version]) => !(id === object.id && version === object.version));
}

/** Whether a delivery's message reached its recipient: taken by its request, or delivered. */
function takenRow(row: WorkerMessageResourceState | undefined): boolean {
  return row !== undefined && (row.takenBy !== undefined || row.status === "delivered");
}

/** `cursor` with `object` recorded at its version, oldest forgotten past the bound. */
function withSeen(cursor: SubscriptionCursor, object: SubscriptionEvent["object"]): SubscriptionCursor["seen"] {
  const rest = cursor.seen.filter(([id]) => id !== object.id);
  return [...rest, [object.id, object.version] as [string, number]].slice(-MAX_CURSOR_OBJECTS);
}

/** Build a provider's service flow. */
export function defineSubscriptionServiceFlow(options: SubscriptionServiceOptions) {
  const { provider, installation } = options;
  const cap = options.capPerHour ?? DEFAULT_SUBSCRIPTION_CAP_PER_HOUR;
  const maxOwnerRuns = options.maxOwnerRuns ?? DEFAULT_MAX_OWNER_RUNS;
  const forwardedKinds: readonly string[] = options.forwards?.kinds ?? [];

  // ---- routing, as the service ---------------------------------------------

  /**
   * The subscriptions the index names on one of the event's threads, of this
   * provider, hearing this kind; and, apart, every one on the thread the event
   * closes, whatever it hears.
   */
  const nominate = handler({
    name: "subscription-nominate",
    inputSchema: subscriptionEventSchema,
    outputSchema: screeningSchema,
    resources: { ...subscriptionResources, ...appReviewResources },
    execute: async (event, ctx): Promise<Screening> => {
      const index = subscriptionIndexOf(ctx);
      const reviewed = await usersOfAppReview(ctx, event);
      const closed = closedThreadOf(event);
      const pending: Screening["pending"] = [];
      const closing: Screening["closing"] = [];
      const named = new Set<string>();
      for (const thread of event.threads) {
        const row = await index.getOptional(indexKeyOf(thread));
        // A candidate is its slot (owner and id) while it is screened: two users' copies of one
        // declared routine share an id. Its owner run names the id alone.
        for (const [subscription, entry] of Object.entries(row?.state.subscriptions ?? {})) {
          if (named.has(subscription) || entry.provider !== event.provider || entry.thread !== thread) continue;
          // A published event reaches its owner alone: anyone else is never screened, judged or counted against the cap.
          if (!ownedBy(entry, event.owner)) continue;
          named.add(subscription);
          if (thread === closed) closing.push({ subscription, entry });
          if (entry.kinds !== undefined && !entry.kinds.includes(event.kind)) continue;
          // An unmatched subscription hears only the kinds the app forwards.
          if (entry.unmatched === true && !forwardedKinds.includes(event.kind)) continue;
          pending.push({ subscription, entry, ...heardAsAppReview(reviewed, entry) });
        }
      }
      return { event, nominated: pending, pending, verdicts: [], closing };
    }
  });

  const finish = handler({
    name: "subscription-routed",
    inputSchema: screeningSchema,
    outputSchema: routedSchema,
    execute: async ({ event, verdicts, nominated, closing }, ctx): Promise<Routed> => {
      const ownerRuns: Routed["ownerRuns"] = [];
      const recorded: Routed["verdicts"] = [];
      const delivered = new Set<string>();
      const runFor = (candidate: Screening["pending"][number], endOnly: boolean, forward?: ForwardMark): Routed["ownerRuns"][number] => ({
        flowKind: options.kind,
        entry: SUBSCRIPTION_DELIVER_ENTRY,
        input: {
          subscription: subscriptionIdOfSlot(candidate.subscription, candidate.entry),
          event,
          ...(endOnly ? { endOnly: true as const } : {}),
          ...(forward === undefined ? {} : { forward })
        },
        owner: {
          userId: candidate.entry.userId,
          orgId: candidate.entry.orgId,
          ...(candidate.entry.tenantId === undefined ? {} : { tenantId: candidate.entry.tenantId })
        },
        rowKey: subscriptionResourceKey(subscriptionIdOfSlot(candidate.subscription, candidate.entry))
      });
      type Candidate = Screening["pending"][number];
      // A subscription with no verdict is refused.
      const verdictOf = (candidate: Candidate) =>
        verdicts.find((v) => v.subscription === candidate.subscription) ?? { subscription: candidate.subscription, pass: false, reason: "no verdict" };
      const ordinary = nominated.filter((c) => c.entry.unmatched !== true);
      const unmatched = nominated.filter((c) => c.entry.unmatched === true);
      const ordinaryVerdicts = ordinary.map(verdictOf);
      // Unheard: every ordinary verdict refused on content (none passed, none failed or held), and no
      // subscription hears it as its thread's close. Read before the owner-run cap, so an event the cap
      // cut off still counts as heard. One that reads the source itself handles nothing, so it doesn't count.
      const closeHeard = closing.some((c) => c.entry.hearsClose === true && handles(c));
      const unheard = ordinaryVerdicts.every((verdict, i) => !handles(ordinary[i]!) || refusedOnContent(verdict)) && !closeHeard;
      const take = (candidate: Candidate, verdict: Routed["verdicts"][number], forward?: ForwardMark): boolean => {
        // Past the cap, a passing subscription is refused: the event reaches no more sessions.
        const capped = verdict.pass && delivered.size >= maxOwnerRuns;
        const kept = capped ? { ...verdict, pass: false, reason: `cap: this event already reaches ${maxOwnerRuns} subscriptions` } : verdict;
        // Recorded by subscription id, as before slots: the slot is the index's own.
        if (recorded.length < MAX_ROUTED_VERDICTS) recorded.push({ ...kept, subscription: subscriptionIdOfSlot(kept.subscription, candidate.entry) });
        if (!kept.pass) return false;
        delivered.add(candidate.subscription);
        ownerRuns.push(runFor(candidate, false, forward));
        return true;
      };
      for (const [i, candidate] of ordinary.entries()) take(candidate, ordinaryVerdicts[i]!);
      const forward: ForwardMark = event.addressed === true ? "addressed" : "inferred";
      let forwarded = 0;
      for (const candidate of unmatched) {
        const verdict = verdictOf(candidate);
        // Heard by another, or a screen that failed or held: an unmatched subscription hears nothing of it.
        const kept = unheard || !verdict.pass ? verdict : { ...verdict, pass: false, reason: "unmatched: another subscription heard it, or a screen failed or held" };
        if (take(candidate, kept, forward)) forwarded += 1;
      }
      // The closed thread's subscriptions the event doesn't reach still end.
      for (const candidate of closing) if (!delivered.has(candidate.subscription)) ownerRuns.push(runFor(candidate, true));
      // Checked once for the event, and only when a run will deliver it to someone who reads its words.
      const mark = closeHeard || nominated.some((c) => delivered.has(c.subscription) && handles(c)) ? await provider.outsideText?.read(outsideTextOf(event), ctx) : undefined;
      const dropped = !forwardedKinds.includes(event.kind)
        ? ("kind not forwarded" as const)
        : unmatched.length === 0
          ? ("no coordinator follows" as const)
          : ("screens refused it" as const);
      return {
        verdicts: recorded,
        verdictsCut: nominated.length - recorded.length,
        ownerRuns: mark === undefined ? ownerRuns : ownerRuns.map((run) => ({ ...run, input: { ...run.input, mark } })),
        ...(unheard ? { unmatched: { forwarded, ...(forwarded === 0 ? { dropped } : {}) } } : {}),
        ...(closeHeard ? { closeHeard: true as const } : {})
      };
    }
  });

  const screens = screenChain({ trustedBots: options.trustedBots ?? [], ...(provider.screens === undefined ? {} : { screens: provider.screens }) });
  const route = sequencer({ name: "subscription-route", inputSchema: subscriptionEventSchema })
    .step(nominate)
    .step(screens)
    .step(finish);

  // ---- delivery, as the subscriber -----------------------------------------

  /** Whether the subscription's user trusts everyone whose words `event` carries: a provider that can't say, or fails, answers no. */
  const trustsWords = async (event: SubscriptionEvent, entry: SubscriptionResourceState, ctx: BlockContext, appReview: boolean): Promise<boolean> => {
    // Installing a reviewer trusted it to steer this user's coding tasks.
    if (appReview) return true;
    try {
      return (await provider.trusts?.(event, entry, ctx)) === true;
    } catch {
      return false;
    }
  };

  /**
   * Deliver `event` on `row`, past its kinds, its private thread's read check, its cursor and its cap.
   * `check` says what the provider's check found in the event, asked only once it is about to be sent.
   * `closeHeard`: the close of a subscription that hears its close, past its kinds and cap.
   * `appReview`: the event is a review the app itself posted for it ({@link heardAsAppReview}).
   */
  const deliverToRow = async (
    ctx: BlockContext,
    subscription: string,
    row: SubscriptionResourceState,
    event: SubscriptionEvent,
    forward: ForwardMark | undefined,
    check: () => Promise<utility.OutsideTextMark | undefined>,
    closeHeard = false,
    appReview = false
  ): Promise<Delivered> => {
    if (!closeHeard && row.kinds !== undefined && !row.kinds.includes(event.kind)) return { act: "refused", reason: "not a kind it hears" };
    // A private thread is read again as this user before anything of it reaches them (ER-4).
    if (event.audience === "private" && !(await provider.canRead(row.thread, ctx))) {
      return { act: "refused", reason: "the thread is no longer readable" };
    }

    // One write takes a slot under the cap and marks the event in flight, or
    // holds it past the cap: two deliveries at once can't both take the last
    // slot. A copy of an event in flight (a redelivery while the first still
    // sends) stops before both, so it spends no slot and marks nothing seen:
    // the first's outcome decides, and a lost first is sent by the next copy.
    const cursorRef = await subscriptionCursorsOf(ctx).getOrCreate(subscription);
    const id = deliveryMessageId(event.object, row.sessionId, row.tenantId);
    // A send the recipient took after its delivery looked (an accepted
    // dispatch) is seen now, on its next copy, without a slot.
    const landed = takenRow((await messageLogOf(ctx).getOptional(id))?.state);
    type Taken = "seen" | "held" | "inflight" | { readonly start: number; readonly held: number };
    // A burst on one subscription contends on its cursor past the engine's own retries.
    const slot =
      (await retryOnConflict(() =>
        updateStateWith<SubscriptionCursor, Taken>(cursorRef, (c) => {
          if (seenBefore(c, event.object)) return { state: c, result: "seen" };
          if (landed) return { state: { ...c, seen: withSeen(c, event.object) }, result: "seen" };
          const now = Date.now();
          if (inFlightNow(c, event.object, now)) return { state: c, result: "inflight" };
          const window = now - c.window.start >= HOUR_MS ? { start: now, sent: 0 } : c.window;
          if (window.sent >= cap && !closeHeard) return { state: { ...c, seen: withSeen(c, event.object), window, held: c.held + 1 }, result: "held" };
          const inFlight = [...liveInFlight(c, now), [event.object.id, event.object.version, now] as [string, number, number]];
          return {
            state: { ...c, window: { start: window.start, sent: window.sent + 1 }, held: 0, inFlight },
            result: { start: window.start, held: c.held }
          };
        })
      )) ?? "seen";
    if (slot === "seen" || slot === "held" || slot === "inflight") return { act: slot };

    /** Give the slot back and clear the mark: the event's next delivery sends it. */
    const giveBack = () =>
      retryOnConflict(() =>
        cursorRef.updateState((c) => ({
          ...c,
          window: c.window.start === slot.start ? { start: c.window.start, sent: Math.max(0, c.window.sent - 1) } : c.window,
          held: c.held + slot.held,
          inFlight: withoutInFlight(c, event.object)
        }))
      );

    // A routine the user saved is heard in their conversation with the worker,
    // which may not be open yet: its derived address opens with the worker named.
    const criteria = { worker: row.worker };
    const conversation = await deriveWorkerSessionId({ userId: row.userId, orgId: row.orgId, flow: row.flow, criteria });
    const opens = conversation === row.sessionId ? { state: criteriaState(criteria) } : {};
    let sent: Awaited<ReturnType<typeof sendServiceMessage>>;
    try {
      // Nobody reads the words sent to a session that reads the source itself, so no model does either.
      const mark = row.readsSource === true ? undefined : await check();
      const { source, author } = outsideTextOf(event);
      // Asked as each event is sent, so an edit to whom the user trusts applies to the next one. Unanswered is no.
      const trusted = await trustsWords(event, row, ctx, appReview);
      sent = await sendServiceMessage(
        ctx,
        installation,
        options.kind,
        {
          sender: serviceSender(row.provider),
          to: { sessionId: row.sessionId, flow: row.flow, worker: row.worker, ...opens },
          text: deliveryText(trusted ? { ...event, title: event.words?.heading ?? event.title } : event, row.thread, slot.held, forward, mark),
          id,
          outside: !trusted,
          ...(mark === undefined ? {} : { outsideText: { ...mark, source, author } }),
          ...(forward === undefined ? {} : { forward: { as: forward, url: event.url } }),
          // FIX-3008: a close it hears names what closed, so a stop naming the same ends.
          // FIX-2990: with how it ended, when the provider said, so the session keeps it without asking again.
          ...(closeHeard && row.closes !== undefined ? { closes: { ...row.closes, ...(event.outcome === undefined ? {} : { outcome: event.outcome }) } } : {}),
          // A published event lands in its publisher's chain, one hop on (FIX-2630 D2); one with neither as before.
          ...(event.hop === undefined || event.chain === undefined ? {} : { after: { hop: event.hop, chain: event.chain } })
        },
        "subscription-deliver"
      );
    } catch (error) {
      await giveBack();
      throw error;
    }
    // A service flow carries no pass that sends again, so a dispatch the host
    // didn't take (lost, or turned away for now) is left unseen and its slot
    // given back: the next delivery of this event (a redelivery, a poll) sends
    // it again under the same id, which lands once. A final refusal is seen:
    // sending again can't help. A dispatch the host accepted isn't seen
    // either until the recipient took it: its request can fail before the
    // take, and only the event's next delivery sends it then. That copy finds
    // it taken, if it was, and stops without a slot.
    const logged = sent.ok ? (await messageLogOf(ctx).getOptional(id))?.state : undefined;
    if (logged !== undefined && !takenRow(logged) && logged.status === "unconfirmed") {
      if (sent.ok && sent.requestId === undefined) {
        await giveBack();
        return { act: "unsent", reason: logged.reason ?? "the host didn't take it" };
      }
      await retryOnConflict(() => cursorRef.updateState((c) => ({ ...c, inFlight: withoutInFlight(c, event.object) })));
      return { act: "sent" };
    }
    // Seen once taken or finally refused, in the write that clears the mark:
    // a stop before this leaves the mark to its lease, and the next copy
    // after it sends again under the same id, which lands once.
    await retryOnConflict(() =>
      cursorRef.updateState((c) => ({
        ...c,
        seen: withSeen(c, event.object),
        held: sent.ok ? c.held : c.held + slot.held,
        inFlight: withoutInFlight(c, event.object)
      }))
    );
    return sent.ok ? { act: "sent" } : { act: "refused", reason: sent.error };
  };

  const screenResources = Object.assign({}, ...Object.values(provider.screens?.custom ?? {}).map((custom) => custom.resources ?? {})) as Record<string, never>;
  const deliver = handler({
    name: "subscription-deliver",
    inputSchema: deliverInputSchema,
    outputSchema: deliveredSchema,
    // The custom screens run again here, and `trusts` may, so the resources they read are declared here too.
    resources: {
      ...screenResources,
      ...subscriptionResources,
      ...workerMessagesResources,
      ...appReviewResources
    } as typeof subscriptionResources & typeof workerMessagesResources,
    execute: async ({ subscription, event, endOnly, forward, mark }, ctx): Promise<Delivered> => {
      const identity = ctx.session.identity;
      // The row decides: this user's, this org's, on, and on this event's thread.
      const row: SubscriptionResourceState | undefined = (await subscriptionsOf(ctx).getOptional(subscription))?.state;
      // The index only nominates, and an entry can outlive what the saved subscription now says (an
      // end, a move to another thread, screens a racing write replaced). The subscription decides; an entry it doesn't
      // back is taken out here, so the index heals on the next event that finds it.
      const heal = async () => {
        for (const thread of event.threads) if (thread !== row?.thread || row?.enabled !== true) await dropFromIndex(ctx, thread, subscription);
        // Then the index as the saved subscription has it, not as this delivery read it: a resume or a
        // reseed that landed meanwhile gets its entry back.
        const ref = await subscriptionsOf(ctx).getOptional(subscription);
        const now = ref === undefined ? undefined : await readCommitted(ref, (committed) => committed);
        if (now?.enabled === true) await syncIndex(ctx, now);
      };
      if (row === undefined || !row.enabled) {
        await heal();
        return { act: "ended" };
      }
      if (row.userId !== identity.userId || row.orgId !== identity.orgId) return { act: "refused", reason: "another user's subscription" };
      if (row.provider !== event.provider || row.provider !== provider.provider || !event.threads.includes(row.thread)) {
        await heal();
        return { act: "refused", reason: "not this subscription's thread" };
      }
      const closes = closedThreadOf(event) === row.thread;
      // FIX-2535 D3: a subscription that hears its close hears it whatever its kinds, screens and cap.
      const closeHeard = closes && row.hearsClose === true;
      // A forward reaches only an unmatched subscription, and an unmatched one hears only forwards.
      if (endOnly !== true && !closeHeard && (forward !== undefined) !== (row.unmatched === true)) {
        return { act: "refused", reason: row.unmatched === true ? "an unmatched subscription hears only what nobody else heard" : "not an unmatched subscription" };
      }
      // The code screens again, on the subscription's own settings: the index entry routing nominated by can be stale.
      // Config and custom screens only: `interest` was judged once, in routing, and isn't asked again per delivery.
      // A posted review is read from the record again, never taken from the run's input.
      const appReview = heardAsAppReview(await usersOfAppReview(ctx, event), row).appReview === true;
      if (endOnly !== true && !closeHeard) {
        const refusals = [
          ...SCREEN_KINDS.map((kind) => {
            const refused = screenRefusal(kind, event, row, { trustedBots: options.trustedBots ?? [] }, appReview);
            return refused === undefined ? undefined : `${kind}: ${refused}`;
          }),
          await customScreensRefusal(provider.screens?.custom ?? {}, event, row, ctx, { appReview })
        ];
        const refused = refusals.find((r) => r !== undefined);
        if (refused !== undefined) {
          // A closing event still ends it, as routing's end-only run would have.
          if (closedThreadOf(event) === row.thread) {
            await unsubscribe(ctx, subscription, "thread_closed");
            return { act: "ended" };
          }
          return { act: "refused", reason: refused };
        }
      }
      if (endOnly === true && !closes) return { act: "refused", reason: "the event doesn't close this subscription's thread" };
      const delivered = endOnly === true && !closeHeard ? undefined : await deliverToRow(ctx, subscription, row, event, forward, async () => mark, closeHeard, appReview);
      // The thread closed: the subscription ends whatever became of the event,
      // except a send the host lost, which the event's next delivery sends
      // first, and a copy of one still sending, whose own delivery ends it.
      if (closes && delivered?.act !== "unsent" && delivered?.act !== "inflight") {
        await unsubscribe(ctx, subscription, "thread_closed");
        return delivered ?? { act: "ended" };
      }
      return delivered!;
    }
  });

  // ---- polling, as the subscriber (FIX-2536) -------------------------------

  const polling = options.poll === true ? installationPolling(installation) : undefined;
  if (polling !== undefined && provider.poll === undefined) {
    throw new Error(`defineSubscriptionServiceFlow: "${provider.provider}" can't be polled: its provider has no poll.`);
  }
  // The poll schedules ride along untyped: blocks reach them through `pollSchedulesOf`, which reads them as declared or not.
  const pollResources = { ...subscriptionResources, ...workerMessagesResources, ...appReviewResources, ...(polling?.resources ?? {}) } as typeof subscriptionResources & typeof workerMessagesResources;

  /** The last reason each user's poll of a thread failed, so a failure that repeats every poll is logged once, and its recovery too. */
  const pollFailures = new Map<string, string>();

  /** The running user's enabled subscriptions on `thread`, in the running org, under no tenant: the only ones its poll reaches (D1, ER-4). */
  const liveOnThread = async (ctx: BlockContext, thread: string): Promise<SubscriptionResourceState[]> => {
    const identity = ctx.session.identity;
    // Every subscription in the cell: its key names its session and thread, not the thread alone.
    return (await subscriptionsOf(ctx).list())
      .map((ref) => ref.state)
      .filter(
        (s) =>
          s.enabled &&
          s.provider === provider.provider &&
          s.thread === thread &&
          s.tenantId === undefined &&
          s.userId === identity.userId &&
          s.orgId === identity.orgId
      );
  };

  /**
   * Whether `close` was sent to `subscription` before it last started. One that reads its source stops itself on a
   * close, maybe before the poll is done with it, and starts again once the thread is open again: that old close
   * doesn't end it. One never sent the close, or sent it since, hasn't started again after it.
   */
  const startedSince = async (ctx: BlockContext, subscription: SubscriptionResourceState, close: SubscriptionEvent): Promise<boolean> => {
    if (subscription.readsSource !== true) return false;
    const sent = (await messageLogOf(ctx).getOptional(deliveryMessageId(close.object, subscription.sessionId, subscription.tenantId)))?.state;
    return sent !== undefined && sent.at <= subscription.at;
  };

  /** Whether a subscription already settled this version: seen, or screened by an earlier poll. */
  const judged = (cursor: SubscriptionCursor | undefined, object: SubscriptionEvent["object"]): boolean =>
    cursor !== undefined && (seenBefore(cursor, object) || (cursor.screened ?? []).some(([id, version]) => id === object.id && version >= object.version));

  const pollInputSchema = z.object({ provider: z.string(), thread: z.string(), key: z.string().optional() }).passthrough();
  const fetchedSchema = z.object({ thread: z.string(), key: z.string(), screenings: z.array(screeningSchema) });

  /**
   * One fire's fetch: the poll's subscriptions, the provider's poll since the
   * mark (with validators only while nothing is owed), and, for each new
   * event, the subscriptions that haven't settled it. Ends the poll when no
   * subscription on it is on, and a declared routine's subscription whose entry left config.
   */
  const pollFetch = handler({
    name: "subscription-poll-fetch",
    inputSchema: pollInputSchema,
    outputSchema: fetchedSchema,
    resources: pollResources,
    execute: async ({ thread, key: requestedKey }, ctx) => {
      const key = requestedKey ?? pollKeyOf(thread);
      const pollRef = await pollSchedulesOf(ctx)!.getOptional(key);
      const poll = pollRef?.state;
      if (pollRef === undefined || poll === undefined || poll.enabled === false) return { thread, key, screenings: [] };
      let subs = await liveOnThread(ctx, thread);
      const kept = new Set(await Promise.all(routineDeclaredOf(installation).map((entry) => declaredRoutineKey(entry.id))));
      for (const sub of subs.filter((s) => s.id.startsWith(DECLARED_ROUTINE_KEY_PREFIX) && !kept.has(s.id))) await unsubscribe(ctx, sub.id, "config_removed");
      subs = subs.filter((s) => !s.id.startsWith(DECLARED_ROUTINE_KEY_PREFIX) || kept.has(s.id));
      if (subs.length === 0) {
        await pollRef.setState({ ...poll, enabled: false });
        return { thread, key, screenings: [] };
      }
      const input = pollScheduleInputSchema.parse(poll.input);
      const owed = input.owed ?? [];
      const failureKey = JSON.stringify([ctx.session.identity.orgId, ctx.session.identity.userId, thread]);
      let result: SubscriptionPollResult;
      try {
        result = await provider.poll!(
          thread,
          {
            ...(input.polledThrough === undefined ? {} : { since: input.polledThrough }),
            // No validator while a delivery is owed, so an unchanged answer can't hide its retry: `etags` then holds the marks alone.
            ...(input.etags === undefined ? {} : { etags: input.etags })
          },
          ctx
        );
      } catch (error) {
        // The fire fails after its dispatch was accepted, so nothing else says why. Said once per reason, not every poll.
        const reason = errorText(error);
        if (pollFailures.get(failureKey) !== reason) console.warn(`[workforce] polling ${thread} failed, and each poll tries again: ${reason}`);
        pollFailures.set(failureKey, reason);
        throw error;
      }
      if (pollFailures.delete(failureKey)) console.warn(`[workforce] polling ${thread} works again`);
      // FIX-2901: an answer, changed or not, is a check; the settle step and a speed-up carry it forward.
      const { fetched: _previous, ...unfetched } = input;
      const rest: PollScheduleInput = { ...unfetched, checkedAt: Date.now() };
      if ("unchanged" in result) {
        await pollRef.setState({ ...poll, input: rest });
        return { thread, key, screenings: [] };
      }
      await pollRef.setState({ ...poll, input: { ...rest, fetched: { through: result.through, ...(result.etags === undefined ? {} : { etags: { ...result.etags } }), ...(result.incomplete === true ? { incomplete: true as const } : {}) } } });
      const cursors = new Map<string, SubscriptionCursor | undefined>();
      for (const sub of subs) cursors.set(sub.id, (await subscriptionCursorsOf(ctx).getOptional(sub.id))?.state);
      const events = result.events
        .filter((e) => e.provider === provider.provider && e.threads.includes(thread))
        // By when each happened: a version counts one object's edits and orders nothing across objects.
        .sort((a, b) => a.at - b.at || (a.object.id < b.object.id ? -1 : a.object.id > b.object.id ? 1 : 0) || a.object.version - b.object.version);
      // A candidate is its slot (owner and id), as routing names one, so the screens see what they see on push.
      const candidateOf = (s: SubscriptionResourceState) => ({ subscription: indexSlotOf(s.userId, s.id), entry: indexEntryOf(s) });
      const screenings: Screening[] = [];
      for (const event of events) {
        // Heard already by an ordinary subscription of this user's: an unmatched one never takes it.
        const heard = subs.some((s) => {
          const cursor = cursors.get(s.id);
          return s.unmatched !== true && s.readsSource !== true && cursor !== undefined && seenBefore(cursor, event.object);
        });
        const reviewed = await usersOfAppReview(ctx, event);
        const candidates = subs
          .filter((s) => (s.kinds === undefined || s.kinds.includes(event.kind)) && !judged(cursors.get(s.id), event.object))
          // An unmatched subscription hears only the kinds the app forwards, and only what nobody heard.
          .filter((s) => s.unmatched !== true || (forwardedKinds.includes(event.kind) && !heard))
          .map(candidateOf)
          .map((c) => ({ ...c, ...heardAsAppReview(reviewed, c.entry) }));
        const closing = closedThreadOf(event) === thread ? (await Promise.all(subs.map(async (s) => ((await startedSince(ctx, s, event)) ? [] : [candidateOf(s)])))).flat() : [];
        if (candidates.length > 0 || closing.length > 0) screenings.push({ event, nominated: candidates, pending: candidates, verdicts: [], closing });
      }
      return { thread, key, screenings };
    }
  });

  const settledSchema = z.object({ delivered: z.number(), screened: z.number(), owed: z.number(), gaveUp: z.number() });

  /**
   * One fire's settling, in the order the events happened: each passed
   * candidate goes through `deliverToRow`, each refusal into that
   * subscription's `screened`, and the mark holds at the time of the oldest
   * event a subscription still owes (D2). An unjudged screen writes nothing,
   * so the next poll judges it; one still owed after {@link POLL_GIVE_UP_AFTER}
   * polls is given up, with a line in its session.
   *
   * **The close invariant.** A close ends a subscription only once nothing up
   * to and including it is still owed to that subscription, whether or not the
   * subscription hears closes. Until then it stays on, nothing after the close
   * reaches it, and the held mark has the next poll fetch the owed events and
   * the close again. Each owed event lands, or is given up after three polls;
   * the close then ends the subscription, in the same fire that settled the
   * last of them. A close always ends its subscriptions in the end, delivered
   * or not, as on push.
   */
  const pollSettle = handler({
    name: "subscription-poll-settle",
    inputSchema: z.object({ fetched: z.object({ thread: z.string(), key: z.string() }), screened: z.array(screeningSchema) }),
    outputSchema: settledSchema,
    resources: { ...screenResources, ...pollResources },
    execute: async ({ fetched: { thread, key }, screened: screenings }, ctx) => {
      const counts = { delivered: 0, screened: 0, owed: 0, gaveUp: 0 };
      const pollRef = await pollSchedulesOf(ctx)!.getOptional(key);
      const poll = pollRef?.state;
      if (pollRef === undefined || poll === undefined || poll.enabled === false) return counts;
      const input = pollScheduleInputSchema.parse(poll.input);
      const subs = new Map((await liveOnThread(ctx, thread)).map((s) => [s.id, s]));
      const toScreen = new Map<string, Array<[string, number, number]>>();
      const screen = (subscription: string, event: SubscriptionEvent) => {
        toScreen.set(subscription, [...(toScreen.get(subscription) ?? []), [event.object.id, event.object.version, event.at]]);
        counts.screened += 1;
      };
      /** Per subscription, the versions this fire left unsettled. */
      const unsettled = new Map<string, SubscriptionEvent[]>();
      const owe = (subscription: string, event: SubscriptionEvent) => unsettled.set(subscription, [...(unsettled.get(subscription) ?? []), event]);

      /**
       * Subscriptions whose thread closed in this batch while they still owe
       * the close (its send lost, in flight, accepted and not yet taken, or
       * not yet judged): nothing after the close reaches them now. The mark
       * holds at the close, so a later poll sends it first and the close ends
       * them, or gives it up after three polls and ends them all the same.
       */
      const closePending = new Set<string>();
      /**
       * Closes owed to a subscription that hears them, deferred unsent behind an
       * earlier event it still owes: a fire that doesn't try one doesn't count
       * toward giving it up, so it is sent once the earlier event lands or is
       * given up. Keyed as the owed count is.
       */
      const deferredCloses = new Set<string>();
      /**
       * The one event this fire sends each subscription that reads the source itself, its latest: one look reads
       * everything before it too. The latest, so that while its send isn't taken it's still owed, and nothing newer hides it.
       */
      const latest = new Map<string, SubscriptionEvent>();
      for (const { event, nominated, verdicts } of screenings) {
        if (closedThreadOf(event) === thread) continue;
        for (const { subscription, entry } of nominated) {
          const id = subscriptionIdOfSlot(subscription, entry);
          if (subs.get(id)?.readsSource === true && verdicts.some((v) => v.subscription === subscription && v.pass)) latest.set(id, event);
        }
      }
      for (const screening of screenings) {
        const { event } = screening;
        /** The provider's check on this event, asked once however many of this user's sessions hear it. */
        let marked: Promise<utility.OutsideTextMark | undefined> | undefined;
        const check = () => (marked ??= Promise.resolve(provider.outsideText?.read(outsideTextOf(event), ctx)));
        /** The subscriptions that still owe this event once this fire is done with it. */
        const stillOwed = new Set<string>();
        const oweNow = (subscription: string) => {
          stillOwed.add(subscription);
          owe(subscription, event);
        };
        type Candidate = Screening["pending"][number];
        /** A candidate's subscription id: its slot, as routing names it, mapped back. */
        const idOf = (candidate: Candidate) => subscriptionIdOfSlot(candidate.subscription, candidate.entry);
        const verdictOf = (candidate: Candidate) => screening.verdicts.find((v) => v.subscription === candidate.subscription);
        // As routing decides it: unheard when every ordinary verdict refused it on content (none passed, failed or was unjudged).
        const ordinary = screening.nominated.filter((c) => c.entry.unmatched !== true);
        const unmatched = screening.nominated.filter((c) => c.entry.unmatched === true);
        const unheard =
          ordinary.filter(handles).every((c) => {
            const verdict = verdictOf(c);
            return verdict !== undefined && refusedOnContent(verdict);
          }) && !screening.closing.some((c) => c.entry.hearsClose === true && handles(c));
        const undecided = ordinary.filter(handles).some((c) => {
          const verdict = verdictOf(c);
          return verdict === undefined || (!verdict.pass && !refusedOnContent(verdict));
        });
        /** Subscriptions this fire sent the event to, ordinary and unmatched together, as routing's finish step counts them. */
        let runs = 0;
        const take = async (candidate: Candidate, forward: ForwardMark | undefined) => {
          const id = idOf(candidate);
          const sub = subs.get(id);
          if (sub === undefined || closePending.has(id)) return;
          const verdict = verdictOf(candidate);
          // No verdict, or a screen that couldn't judge (an outage): nothing is written, so the next poll judges it.
          if (verdict === undefined || (!verdict.pass && !refusedOnContent(verdict))) {
            oweNow(id);
            return;
          }
          // Refused, or past the owner-run cap: refused for good, as routing refuses past `maxOwnerRuns` on push.
          if (!verdict.pass || runs >= maxOwnerRuns) {
            screen(id, event);
            return;
          }
          if (sub.readsSource === true && closedThreadOf(event) !== thread && latest.get(id) !== event) {
            const cursorRef = await subscriptionCursorsOf(ctx).getOrCreate(id);
            await retryOnConflict(() => cursorRef.updateState((c) => ({ ...c, seen: withSeen(c, event.object) })));
            return;
          }
          runs += 1;
          const delivered = await deliverToRow(ctx, id, sub, event, forward, check);
          if (delivered.act === "refused") screen(id, event);
          else if (delivered.act === "unsent" || delivered.act === "inflight") oweNow(id);
          else if (delivered.act === "sent") {
            counts.delivered += 1;
            // Accepted and not yet taken: unseen, so still owed until a later poll finds it taken.
            const cursor = (await subscriptionCursorsOf(ctx).getOptional(id))?.state;
            if (cursor !== undefined && !seenBefore(cursor, event.object)) oweNow(id);
          }
        };
        for (const candidate of ordinary) await take(candidate, undefined);
        // What nobody heard goes to an unmatched subscription, marked as routing marks it. Heard by another: it's
        // refused for good. An ordinary screen still undecided: it waits, so the next poll decides it.
        const forward: ForwardMark = event.addressed === true ? "addressed" : "inferred";
        for (const candidate of unmatched) {
          if (unheard) await take(candidate, forward);
          else if (undecided) oweNow(idOf(candidate));
          else screen(idOf(candidate), event);
        }
        // The thread closed: its subscriptions end, except one that still owes the close, which a later poll settles first.
        for (const candidate of screening.closing) {
          const id = idOf(candidate);
          // Owed the close itself, or anything before it in this fetch: the close waits (the close invariant).
          if (stillOwed.has(id) || (unsettled.get(id)?.length ?? 0) > 0) {
            // One that hears its close owes it too, untried, so giving up the earlier event can't end it unsent.
            if (!stillOwed.has(id) && subs.get(id)?.hearsClose === true && !closePending.has(id)) {
              oweNow(id);
              deferredCloses.add(`${id}\n${event.object.id}\n${event.object.version}`);
            }
            closePending.add(id);
          }
          if (!subs.has(id) || closePending.has(id)) continue;
          // One that hears its close is sent it first, whatever its kinds, screens and cap; a send not yet
          // taken leaves the close owed, so a later poll lands it and then ends the subscription.
          const sub = subs.get(id)!;
          if (sub.hearsClose === true) {
            const delivered = await deliverToRow(ctx, id, sub, event, undefined, check, true);
            if (delivered.act === "sent") counts.delivered += 1;
            const cursor = (await subscriptionCursorsOf(ctx).getOptional(id))?.state;
            if (delivered.act === "unsent" || delivered.act === "inflight" || (delivered.act === "sent" && cursor !== undefined && !seenBefore(cursor, event.object))) {
              oweNow(id);
              closePending.add(id);
              continue;
            }
          }
          await unsubscribe(ctx, id, "thread_closed");
          subs.delete(id);
          unsettled.delete(id);
        }
      }

      // What is still owed, counted across polls: past the bound, given up.
      const previous = new Map((input.owed ?? []).map(([sub, id, version, polls]) => [`${sub}\n${id}\n${version}`, polls]));
      const owed: Array<[string, string, number, number, number]> = [];
      for (const [subscription, events] of unsettled) {
        const sub = subs.get(subscription);
        if (sub === undefined) continue;
        for (const event of events) {
          const owedKey = `${subscription}\n${event.object.id}\n${event.object.version}`;
          const polls = (previous.get(owedKey) ?? 0) + (deferredCloses.has(owedKey) ? 0 : 1);
          if (polls < POLL_GIVE_UP_AFTER) {
            owed.push([subscription, event.object.id, event.object.version, polls, event.at]);
            continue;
          }
          screen(subscription, event);
          counts.gaveUp += 1;
          await sendServiceMessage(
            ctx,
            installation,
            options.kind,
            {
              sender: serviceSender(sub.provider),
              to: { sessionId: sub.sessionId, flow: sub.flow, worker: sub.worker },
              outside: true,
              text: `An event on ${sub.thread} couldn't be delivered after ${POLL_GIVE_UP_AFTER} polls and was given up: ${event.title} ${event.url}`,
              id: `${deliveryMessageId(event.object, sub.sessionId, sub.tenantId)}:gave-up`
            },
            "subscription-poll-settle"
          ).catch(() => undefined);
          // A close given up still ends its subscription (below), once nothing earlier is owed.
          if (closedThreadOf(event) === sub.thread) closePending.add(subscription);
        }
      }
      // The close invariant: a subscription whose thread closed ends here once nothing up to the close is owed to it.
      for (const subscription of closePending) {
        if (!subs.has(subscription) || owed.some(([s]) => s === subscription)) continue;
        await unsubscribe(ctx, subscription, "thread_closed");
        subs.delete(subscription);
      }
      counts.owed = owed.length;

      const fetched = input.fetched;
      // A provider that read less than everything since the mark says so; each session hears it, not silence.
      if (fetched?.incomplete === true) {
        for (const sub of subs.values()) {
          await sendServiceMessage(
            ctx,
            installation,
            options.kind,
            {
              sender: serviceSender(sub.provider),
              to: { sessionId: sub.sessionId, flow: sub.flow, worker: sub.worker },
              outside: true,
              text: `${sub.thread} was busier than one poll reads: some of its events since the last poll may be missing here. Check it directly.`,
              id: `sub_poll-incomplete@${fetched.through}:${sub.sessionId}`
            },
            "subscription-poll-settle"
          ).catch(() => undefined);
        }
      }
      const polledThrough = owed.length > 0 ? Math.min(...owed.map(([, , , , at]) => at)) : (fetched?.through ?? input.polledThrough);
      for (const [subscription, entries] of toScreen) {
        const cursorRef = await subscriptionCursorsOf(ctx).getOptional(subscription);
        if (cursorRef === undefined) continue;
        await retryOnConflict(() =>
          cursorRef.updateState((c) => ({ ...c, screened: [...(c.screened ?? []), ...entries].slice(-MAX_SCREENED) }))
        );
      }
      // `screened` prunes once the mark passes an entry: a fetch from the mark never returns it again.
      if (polledThrough !== undefined) {
        for (const subscription of subs.keys()) {
          const cursorRef = await subscriptionCursorsOf(ctx).getOptional(subscription);
          if (cursorRef === undefined || !(cursorRef.state.screened ?? []).some(([, , at]) => at < polledThrough)) continue;
          await retryOnConflict(() => cursorRef.updateState((c) => ({ ...c, screened: (c.screened ?? []).filter(([, , at]) => at >= polledThrough) })));
        }
      }

      // The cadence: the fastest of the subscriptions still on.
      const minutes = Math.min(...[...subs.values()].map((s) => s.everyMinutes ?? polling!.everyMinutes));
      const { fetched: _fetched, owed: _owed, etags: _etags, polledThrough: _mark, ...rest } = input;
      const reached = fetched?.etags ?? input.etags;
      const etags = owed.length === 0 ? reached : pollMarksOf(reached);
      const next: PollScheduleInput = {
        ...rest,
        ...(polledThrough === undefined ? {} : { polledThrough }),
        ...(etags === undefined ? {} : { etags }),
        ...(owed.length === 0 ? {} : { owed })
      };
      if (subs.size === 0) {
        await pollRef.setState({ ...poll, enabled: false, input: next });
      } else if (Number.isFinite(minutes) && minutes !== input.everyMinutes) {
        await pollRef.setState(pollScheduleState(provider.provider, thread, minutes, next));
      } else {
        await pollRef.setState({ ...poll, input: next });
      }
      return counts;
    }
  });

  const pollThread = handler({
    name: "subscription-poll-thread",
    inputSchema: fetchedSchema,
    outputSchema: z.object({ thread: z.string(), key: z.string() }),
    execute: async ({ thread, key }) => ({ thread, key })
  });

  const pollFire = sequencer({ name: "subscription-poll", inputSchema: pollInputSchema })
    .step(pollFetch)
    .parallel({
      fetched: pollThread,
      screened: { connector: (fetched: z.infer<typeof fetchedSchema>) => fetched.screenings, block: sequencer({ name: "subscription-poll-screens", inputSchema: z.array(screeningSchema) }).forEach(screens) }
    })
    .step(pollSettle);

  const schedules: SchedulesConfig | undefined =
    polling === undefined
      ? undefined
      : {
          resolve: createResourceCollectionScheduleResolver({
            collection: polling.resources[SUBSCRIPTION_POLLS_RESOURCE],
            blocks: { [SUBSCRIPTION_POLL_HANDLER]: pollFire },
            // One session per poll, not one per fire: the flow's retention caps its history.
            session: "per-schedule"
          }),
          index: polling.index
        };

  const webhooks: WebhookConfig | undefined =
    options.normalize === undefined ? undefined : { [provider.provider]: { service: { entry: SUBSCRIPTION_ROUTE_ENTRY, normalize: options.normalize } } };
  return defineFlow({
    kind: options.kind,
    description: `Takes ${provider.provider} events in and routes them to the workers subscribed to them. Each delivery runs once, as a one-off run.`,
    actions: {},
    ...(webhooks === undefined ? {} : { webhooks }),
    ...(schedules === undefined ? {} : { schedules }),
    // A day of history in each of the flow's sessions: a poll's, the routing's
    // and each row's owner runs. Nothing reads further back; what a poll or a
    // routing keeps lives in its resources.
    session: { retention: { maxAge: "24h" } },
    resources: pollResources,
    internal: {
      actions: {
        [SUBSCRIPTION_ROUTE_ENTRY]: {
          inputSchema: subscriptionEventSchema,
          block: route,
          ...(options.published === true ? { service: { provider: provider.provider, senderName: publisherName } } : {})
        },
        [SUBSCRIPTION_DELIVER_ENTRY]: { inputSchema: deliverInputSchema, block: deliver }
      }
    }
  })();
}
