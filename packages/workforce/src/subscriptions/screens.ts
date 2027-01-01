// FIX-2534 D1; FIX-2537.
/**
 * The code screens: five fixed config kinds, and the app's own custom
 * screens, with no model.
 *
 * `sender` and `own` run on every subscription; `labels`, `words` and `allow`
 * run when a subscription lists them, and every one it lists must pass, two
 * of one kind included.
 *
 * - `sender` fails closed (epic Q1): members and collaborators pass, a bot
 *   passes when the service lists it, or on to the custom screen a host's
 *   subscription names in `botsScreenedBy`, and an outsider (or a
 *   sender of unknown role) passes only a subscription that opted in.
 * - `own` drops the subscriber's own actions, except a review the app itself
 *   posted for the subscriber's coding task (`appReview`, `app-reviews.ts`).
 * - `labels`: the event carries one of the listed labels.
 * - `words`: the title or text holds one of the listed words, ignoring case.
 * - `allow`: the sender is one of the listed ids.
 * - `custom`: the app's function of that name, declared once on
 *   the provider, `(event, entry, ctx) => string | undefined`, awaited: a
 *   string refuses with it, `undefined` passes, and a throw, a rejection or
 *   any other answer refuses as `custom:<name>: failed`. It may read what the
 *   app keeps (a document row, a permission at the provider) through `ctx` and
 *   the resources it declares; it never asks a model, which only `interest`
 *   does.
 *
 * Each screen is one step of the chain (`chain.ts`), taken while a
 * subscription is still undecided, so the first refusal stops that
 * subscription. Every step answers in one verdict per subscription,
 * `{ subscription, pass, reason }`. A subscription with no verdict is refused.
 *
 * **The unheard seam**: an event is unheard,
 * and may be forwarded as unmatched, only when every refusal was on its
 * content. {@link refusedOnContent} says which were: not `interest: unjudged`,
 * not a screen marked `failed`, not `no verdict`.
 */
import { handler } from "@flow-state-dev/core";
import { subscriptionEventSchema, type BlockContext, type DeclaredResourceEntry, type EvaluationModel, type SubscriptionEvent } from "@flow-state-dev/core/types";
import { z } from "zod";
import { botsHandedOn, indexEntrySchema, isLegacyReviewedFollow, type IndexEntry, type ScreenKind } from "./rows";

/**
 * One verdict: a subscription, whether it passed, and the screen that decided it and why. **Pinned** (D1).
 * `failed` marks a refusal by a screen that couldn't run (it threw, answered with no string, or isn't
 * declared): it decided nothing about the event. Set only by the screens themselves, never read off a reason.
 */
export const screenVerdictSchema = z.object({ subscription: z.string().min(1), pass: z.boolean(), reason: z.string(), failed: z.literal(true).optional() });

export type ScreenVerdict = z.infer<typeof screenVerdictSchema>;

/**
 * A subscription the index nominated: its id, and what the screens read of it. `appReview`: the event
 * is a review the app posted, with findings, for this subscription's user (`app-reviews.ts`). Only the
 * lookup that nominates sets it: an event and an index entry have no such field.
 */
const candidateSchema = z.object({ subscription: z.string().min(1), entry: indexEntrySchema, appReview: z.literal(true).optional() });

export type Candidate = z.infer<typeof candidateSchema>;

/** What the chain carries from step to step: the event, who is still undecided, and the verdicts so far. */
export const screeningSchema = z.object({
  event: subscriptionEventSchema,
  /** Every subscription the selection nominated: each gets a verdict, or is refused for having none. */
  nominated: z.array(candidateSchema),
  pending: z.array(candidateSchema),
  verdicts: z.array(screenVerdictSchema),
  /**
   * The subscriptions to the thread this event closes, whatever kinds they
   * hear and whatever the screens make of it: each ends (ER-7 as amended).
   */
  closing: z.array(candidateSchema).default([])
});

export type Screening = z.infer<typeof screeningSchema>;

/** What the screens are built with: the bots the service lets through. */
export interface ScreenOptions {
  readonly trustedBots: readonly string[];
}

// FIX-2789 amends FIX-2537 D2: a custom screen may await what the app keeps.
/**
 * An app's own screen (D2): a function over the event, what the screens read
 * of the subscription, and the running request. `undefined` passes; a string
 * refuses, and is the reason. It runs in routing, in the service's request,
 * and again at delivery, as the subscriber: an answer it reads (a document
 * row, a permission) is read each time, so an edit applies to the next event.
 */
export interface CustomScreen {
  /** What it passes, in a few words: the subscribe tool lists it, so a model knows when to list it. */
  readonly describe: string;
  readonly screen: (event: SubscriptionEvent, entry: IndexEntry, ctx: BlockContext, marks: ScreenMarks) => string | undefined | Promise<string | undefined>;
  /** The resources it reads, declared on the steps that run it so the request carries them. */
  readonly resources?: Readonly<Record<string, DeclaredResourceEntry>>;
}

/** What the server knows of an event for one subscription, beside the event itself. */
export interface ScreenMarks {
  /** The event is a review the app itself posted for this subscription's coding task. */
  readonly appReview: boolean;
}

/** The screens an app adds on one provider, declared once (D2). */
export interface SubscriptionScreens {
  /**
   * The one evaluation model the `interest` screen asks: a model string the
   * app's resolver turns into one, or one. Without it, `subscribe` refuses a
   * subscription that lists `interest`.
   */
  readonly interestModel?: string | EvaluationModel;
  /** The app's custom screens by name, run in this order. A subscription lists one as `{ screen: "custom", name }`. */
  readonly custom?: Readonly<Record<string, CustomScreen>>;
}

/** The reason a subscription is refused when its interest couldn't be judged: not on content. **Pinned** (D1). */
export const INTEREST_UNJUDGED = "interest: unjudged";

/**
 * Whether a verdict refused the event on its content. `interest: unjudged`, a
 * screen that failed (marked `failed`), and `no verdict` are not, so an
 * outage leaves an event unheard by nobody's choice, never forwarded (D1).
 */
export function refusedOnContent(verdict: ScreenVerdict): boolean {
  return !verdict.pass && verdict.reason !== INTEREST_UNJUDGED && verdict.reason !== "no verdict" && verdict.failed !== true;
}

/** One config screen's answer for one subscription: `undefined` to pass, or why it refused. `appReview` as {@link ScreenMarks} says; absent, no. */
export function screenRefusal(kind: ScreenKind, event: SubscriptionEvent, entry: IndexEntry, options: ScreenOptions, appReview = false): string | undefined {
  switch (kind) {
    case "sender": {
      // FIX-3315: a follow that reads the thread itself hears whoever sent it.
      if (entry.readsSource === true) return undefined;
      const role = event.sender.role;
      if (role === "member" || role === "collaborator") return undefined;
      if (role === "bot") {
        if (options.trustedBots.includes(event.sender.id)) return undefined;
        // FIX-2873: a subscription a host made with `botsScreenedBy` hands any bot on to that custom screen, which decides.
        if (botsHandedOn(entry) !== undefined) return undefined;
        return `bot "${event.sender.id}" isn't one the service lets through`;
      }
      const outsidersPass = entry.outsiders === true;
      return outsidersPass ? undefined : `"${event.sender.id}" is outside the project (${role}), and this subscription takes no outsiders`;
    }
    case "own":
      return !appReview && entry.readsSource !== true && entry.self !== undefined && event.sender.id === entry.self ? "the subscriber's own action" : undefined;
    case "labels":
      for (const listed of entry.screens) {
        if (listed.screen === "labels" && !listed.any.some((label) => event.labels.includes(label))) return `none of the labels ${listed.any.join(", ")}`;
      }
      return undefined;
    case "words": {
      const body = `${event.title}\n${event.text}`.toLowerCase();
      for (const listed of entry.screens) {
        if (listed.screen === "words" && !listed.any.some((word) => body.includes(word.toLowerCase()))) return `none of the words ${listed.any.join(", ")}`;
      }
      return undefined;
    }
    case "allow":
      // FIX-2873; BP-034: a follow from before the trusted reviewers' list hears no one, never its old fixed list.
      if (isLegacyReviewedFollow(entry)) return "a follow saved before the trusted reviewers' list hears no one until the run follows its pull request again";
      for (const listed of entry.screens) {
        if (listed.screen !== "allow") continue;
        // With `bots`, a bot is matched against `bots` and anyone else against `ids`, never across.
        const allowed = listed.bots === undefined ? listed.ids : event.sender.role === "bot" ? listed.bots : listed.ids;
        if (!allowed.includes(event.sender.id)) return `"${event.sender.id}" isn't an allowed ${event.sender.role === "bot" && listed.bots !== undefined ? "bot" : "sender"}`;
      }
      return undefined;
  }
}

/** A step over the undecided: `refusal` answers each, a refusal becomes a verdict, a pass stays undecided for the next. */
type Refusal = string | { readonly reason: string; readonly failed: true } | undefined;

function refusingStep(
  name: string,
  refusal: (event: SubscriptionEvent, entry: IndexEntry, ctx: BlockContext, marks: ScreenMarks) => Refusal | Promise<Refusal>,
  resources?: Readonly<Record<string, DeclaredResourceEntry>>
) {
  return handler({
    name,
    inputSchema: screeningSchema,
    outputSchema: screeningSchema,
    ...(resources === undefined ? {} : { resources }),
    execute: async (screening: Screening, ctx): Promise<Screening> => {
      const pending: Candidate[] = [];
      const verdicts = [...screening.verdicts];
      for (const candidate of screening.pending) {
        const refused = await refusal(screening.event, candidate.entry, ctx, { appReview: candidate.appReview === true });
        if (refused === undefined) pending.push(candidate);
        else if (typeof refused === "string") verdicts.push({ subscription: candidate.subscription, pass: false, reason: refused });
        else verdicts.push({ subscription: candidate.subscription, pass: false, reason: refused.reason, failed: true });
      }
      return { ...screening, pending, verdicts };
    }
  });
}

/** Run one config screen over the undecided. */
export function screenStep(kind: ScreenKind, options: ScreenOptions) {
  return refusingStep(`subscription-screen-${kind}`, (event, entry, _ctx, marks) => {
    const refused = screenRefusal(kind, event, entry, options, marks.appReview);
    return refused === undefined ? undefined : `${kind}: ${refused}`;
  });
}

/** Whether `entry` lists the custom screen `name`. */
const listsCustom = (entry: IndexEntry, name: string) => entry.screens.some((listed) => listed.screen === "custom" && listed.name === name);

/** A custom screen that couldn't run: it threw or rejected, or answered with something other than a string or `undefined`. */
const SCREEN_FAILED = { failed: true } as const;

/**
 * One custom screen's answer for one subscription: `undefined` to pass, the app's reason, or
 * {@link SCREEN_FAILED} when the screen couldn't run. An app's own reason is never read as a failure,
 * whatever it says.
 */
async function customRefusal(
  screen: CustomScreen["screen"],
  event: SubscriptionEvent,
  entry: IndexEntry,
  ctx: BlockContext,
  marks: ScreenMarks
): Promise<string | typeof SCREEN_FAILED | undefined> {
  let answer: unknown;
  try {
    answer = await screen(event, entry, ctx, marks);
  } catch {
    return SCREEN_FAILED;
  }
  if (answer === undefined) return undefined;
  if (typeof answer === "string") return answer;
  return SCREEN_FAILED;
}

/** A custom screen's verdict reason: `custom:<name>: <why>`, or `custom:<name>: failed` marked failed. */
function customVerdict(name: string, refused: string | typeof SCREEN_FAILED): Refusal {
  return typeof refused === "string" ? `custom:${name}: ${refused}` : { reason: `custom:${name}: failed`, failed: true };
}

/** Run the custom screen `name` over the undecided that list it. */
export function customScreenStep(name: string, custom: CustomScreen) {
  return refusingStep(
    `subscription-screen-custom-${name}`,
    async (event, entry, ctx, marks) => {
      const refused = listsCustom(entry, name) ? await customRefusal(custom.screen, event, entry, ctx, marks) : undefined;
      return refused === undefined ? undefined : customVerdict(name, refused);
    },
    custom.resources
  );
}

/** The first custom screen `entry` lists that the provider doesn't declare. */
const undeclaredCustom = (entry: IndexEntry, declared: readonly string[]) =>
  entry.screens.find((listed) => listed.screen === "custom" && !declared.includes(listed.name)) as { name: string } | undefined;

/** Whether an undecided subscription lists a custom screen the provider doesn't declare. */
export const listsUndeclaredCustom = (declared: readonly string[]) => (screening: Screening) =>
  screening.pending.some((candidate) => undeclaredCustom(candidate.entry, declared) !== undefined);

/** Refuse, as `custom:<name>: failed` marked failed, the undecided that list a custom screen the provider no longer declares: it can't run. */
export function undeclaredCustomStep(declared: readonly string[]) {
  return refusingStep("subscription-screen-custom-undeclared", (_event, entry) => {
    const missing = undeclaredCustom(entry, declared);
    return missing === undefined ? undefined : { reason: `custom:${missing.name}: failed`, failed: true };
  });
}

/**
 * Every custom screen `entry` lists, in the provider's declared order, then any it lists that the
 * provider doesn't declare: the first refusal's reason, or `undefined` when all pass. Delivery reads it
 * on the committed subscription, as routing's custom steps did on the index entry.
 */
export async function customScreensRefusal(
  custom: Readonly<Record<string, CustomScreen>>,
  event: SubscriptionEvent,
  entry: IndexEntry,
  ctx: BlockContext,
  marks: ScreenMarks
): Promise<string | undefined> {
  for (const [name, screen] of Object.entries(custom)) {
    if (!listsCustom(entry, name)) continue;
    const refused = await customRefusal(screen.screen, event, entry, ctx, marks);
    if (refused !== undefined) {
      const verdict = customVerdict(name, refused);
      return typeof verdict === "string" ? verdict : verdict!.reason;
    }
  }
  const missing = undeclaredCustom(entry, Object.keys(custom));
  return missing === undefined ? undefined : `custom:${missing.name}: failed`;
}

/** Every subscription still undecided after every screen it lists passed it. */
export const passRest = handler({
  name: "subscription-screens-passed",
  inputSchema: screeningSchema,
  outputSchema: screeningSchema,
  execute: async (screening: Screening): Promise<Screening> => ({
    ...screening,
    pending: [],
    verdicts: [
      ...screening.verdicts,
      ...screening.pending.map((c) => ({ subscription: c.subscription, pass: true, reason: "passed its screens" }))
    ]
  })
});

/** Whether a subscription is still undecided. */
export const undecided = (screening: Screening) => screening.pending.length > 0;
