// FIX-2534, epic FIX-2471 ER-6; FIX-2535.
/**
 * The normalized subscription event: the one
 * shape an outside event takes before a service flow routes it to the
 * sessions that subscribed to one of its threads.
 *
 * Push (a verified webhook, `WebhookInboundEvent`) and poll both map into it;
 * the provider's own `normalize` does the mapping, and the service flow's
 * routing entry takes it as input. It carries what routing and a subscriber
 * read, and nothing of the raw request: no headers, no bytes, a bounded text.
 *
 * - `threads`: the thread keys the event is on, **widest first**
 *   (`github:acme/api`, then `github:acme/api#412`). A subscription names one.
 * - `object`: the thing that changed, and its version. A subscription sees an
 *   object's version once; a session gets it once.
 * - `sender.role`: who sent it, as the provider sees them. `unknown` reads as
 *   an outsider's (the screens fail closed, epic Q1).
 * - `audience`: `private` when the thread is not public. A private event is
 *   checked again, as its subscriber, before it is delivered (ER-4).
 * - `closes`: the last and narrowest of `threads` closed with this event (a PR
 *   merged or closed); the wider ones stay open. The subscriptions to that
 *   thread end, whether or not it reached them (ER-7 as amended).
 * - `outcome`: with `closes`, how the thread ended, in the provider's own word
 *   (GitHub's `merged` or `closed`), so a subscriber can keep it without
 *   asking the provider again. Absent on an event that doesn't say.
 * - `addressed`: the event asks the app's agent (it mentions, assigns or
 *   requests review from a handle the app names). The provider's judgment
 *   from the raw payload, set by its `normalize`; never model input.
 * - `hop` and `chain`: where a published event stands in its publisher's
 *   exchange: the message chain the publish paid its place in, and the hop
 *   one before that place. Set together, and only by a publish; a webhook's
 *   `normalize` and a poll never set them. A delivery of an event that
 *   carries them lands in that chain at `hop + 1`, where a message sent in
 *   the publish's place would; one with neither reads as hop 0 and no
 *   chain, as before.
 * - `owner`: the one user, in the one tenant, a published event may reach,
 *   stamped by the host from the publisher's own identity. Routing nominates
 *   only that user's subscriptions in that tenant. Never set by a webhook's
 *   `normalize` or a poll, whose events reach every subscriber.
 * - `words`: whose words the event carries, for a provider that tells the people a
 *   user trusts from anyone else. Absent, nobody can be named, so nobody is trusted.
 */
import { z } from "zod";

/** The most text an event carries. A longer body is cut by the provider's `normalize`, never stored whole. */
export const MAX_SUBSCRIPTION_EVENT_TEXT = 4_000;

/** Who sent an event, as the provider sees them. */
export const SUBSCRIPTION_SENDER_ROLES = ["member", "collaborator", "bot", "outsider", "unknown"] as const;

export type SubscriptionSenderRole = (typeof SUBSCRIPTION_SENDER_ROLES)[number];

/** The normalized event. Strict: a key it doesn't name is refused, so raw request parts can't ride along. */
export const subscriptionEventSchema = z
  .object({
    /** The provider key (`github`, `slack`): a subscription names one. */
    provider: z.string().min(1),
    /** The thread keys the event is on, widest first. */
    threads: z.array(z.string().min(1)).min(1),
    /** What happened (`review`, `check`, `comment`, `message`): a subscription may list the kinds it hears. */
    kind: z.string().min(1),
    /** The object that changed and its version: what a subscription sees once. */
    object: z.object({ id: z.string().min(1), version: z.number().int().min(0) }).strict(),
    sender: z
      .object({ id: z.string().min(1), name: z.string(), role: z.enum(SUBSCRIPTION_SENDER_ROLES) })
      .strict(),
    audience: z.enum(["public", "private"]),
    title: z.string(),
    text: z.string().max(MAX_SUBSCRIPTION_EVENT_TEXT),
    labels: z.array(z.string()),
    url: z.string(),
    /** When the service received it, in ms. */
    received: z.number(),
    /** When it happened at the provider, in ms. */
    at: z.number(),
    /** The provider's delivery id: provenance only, never a dedupe key. */
    deliveryId: z.string().min(1).optional(),
    /** The last and narrowest of `threads` closed with this event. */
    closes: z.literal(true).optional(),
    /** With `closes`: how the thread ended, in the provider's word (`merged`, `closed`). */
    outcome: z.string().min(1).max(40).optional(),
    /** The event asks the app's agent: it mentions, assigns or requests review from one of the app's agent handles. */
    addressed: z.literal(true).optional(),
    /** One before the place the publish paid in `chain`: its deliveries land at `hop + 1`. With `chain`, only on a published event. */
    hop: z.number().int().min(0).optional(),
    /** The message chain the publish paid its place in. With `hop`, only on a published event. */
    chain: z.string().min(1).optional(),
    /** The one user (in its tenant, when it has one) a published event may reach. Stamped by the host, only on a published event. */
    owner: z.object({ userId: z.string().min(1), tenantId: z.string().min(1).optional() }).strict().optional(),
    /** Whose words the event carries. Absent when the provider can't say: the event is then no one's the user trusts. */
    words: z
      .object({
        /** Everyone whose words or act it is, as `sender.id` names them: the text's author, and whoever edited it or acted on it. */
        writers: z.array(z.object({ id: z.string().min(1), bot: z.boolean() }).strict()).min(1),
        /** The title with nothing in it that someone else may have written (a pull request's own title). */
        heading: z.string(),
        /** The text's id at the provider, when its last editor isn't known yet and has to be looked up. */
        node: z.string().min(1).optional()
      })
      .strict()
      .optional()
  })
  .strict();

export type SubscriptionEvent = z.infer<typeof subscriptionEventSchema>;
