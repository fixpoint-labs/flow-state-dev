// FIX-1989 D2; FIX-3159.
/**
 * The limits on worker messages an app sets through `hireWorkforce`'s
 * `messages`: how many messages a chain may pass with no user in between
 * (`budget`, the backstop), how many one turn may send (`perTurn`), and the
 * model the loop check runs on (`check`), and how a session a message names
 * is read (`resolveSession`). A leaf module, so the session factory reads them
 * without importing the installation.
 */
import type { BlockContext } from "@flow-state-dev/core/types";

/** A chain of worker messages with no user in between stops after this many, when the app sets none. */
export const DEFAULT_MESSAGE_BUDGET = 60;

/** The model the loop check runs on, when the app sets none: the app's cheap model. */
const DEFAULT_LOOP_CHECK_MODEL = "intent/utility";

/** One turn sends at most this many messages, when the app sets none. */
export const DEFAULT_MESSAGES_PER_TURN = 3;

// FIX-3318 D2.
/** How many of a message board's latest messages a turn on it reads, when the app sets none. */
const DEFAULT_MESSAGE_BOARD_WINDOW = 20;

/** What `hireWorkforce`'s `messages` takes. */
export interface MessageLimits {
  /** The most worker messages in a chain with no user's turn between them. Omitted, 60. */
  readonly budget?: number;
  /** The most messages one turn sends. Omitted, 3. */
  readonly perTurn?: number;
  /** How many of a message board's latest messages a turn on it reads. Omitted, 20. */
  readonly boardWindow?: number;
  /** The loop check, run on a send each time a chain fills a window of 6 (`./loop-check`). */
  readonly check?: {
    /** The model it runs on. Omitted, `intent/utility`. */
    readonly model?: string;
  };
  // FIX-3318 D4.
  /**
   * The session id a message to `{ session }` names, from what the sender
   * wrote: an app's own word for a session (Workstation's `main:<worker>`), or the
   * id as given. Run in the sending turn; what it returns is checked on its
   * own record as any `{ session }` is, so a name it doesn't know is refused.
   * Omitted, the id as given.
   */
  readonly resolveSession?: SessionResolver;
}

/** {@link MessageLimits.resolveSession}. */
export type SessionResolver = (ctx: BlockContext, session: string) => string | Promise<string>;

/** The session as the sender wrote it. */
const asGiven: SessionResolver = (_ctx, session) => session;

/** The limits as a send reads them, every one set. */
export interface ResolvedMessageLimits {
  readonly budget: number;
  readonly perTurn: number;
  readonly boardWindow: number;
  readonly check: { readonly model: string };
  readonly resolveSession: SessionResolver;
}

const limits = new WeakMap<object, ResolvedMessageLimits>();

/**
 * Set the message limits for `installation`. `hireWorkforce`'s `messages` calls it.
 *
 * @throws When a limit isn't a whole number of at least one.
 */
export function setMessageLimits(installation: object, given: MessageLimits): void {
  for (const key of ["budget", "perTurn", "boardWindow"] as const) {
    const value = given[key];
    if (value !== undefined && (!Number.isInteger(value) || value < 1)) {
      throw new Error(`hireWorkforce: messages.${key} must be a whole number of at least 1; got ${String(value)}.`);
    }
  }
  const model = given.check?.model;
  if (model !== undefined && (typeof model !== "string" || model.trim() === "")) {
    throw new Error(`hireWorkforce: messages.check.model must be a model name; got ${JSON.stringify(model)}.`);
  }
  limits.set(installation, {
    budget: given.budget ?? DEFAULT_MESSAGE_BUDGET,
    perTurn: given.perTurn ?? DEFAULT_MESSAGES_PER_TURN,
    boardWindow: given.boardWindow ?? DEFAULT_MESSAGE_BOARD_WINDOW,
    check: { model: model ?? DEFAULT_LOOP_CHECK_MODEL },
    resolveSession: given.resolveSession ?? asGiven
  });
}

/** The message limits `installation`'s `hireWorkforce` set, or the defaults. */
export function messageLimitsOf(installation: object): ResolvedMessageLimits {
  return (
    limits.get(installation) ?? {
      budget: DEFAULT_MESSAGE_BUDGET,
      perTurn: DEFAULT_MESSAGES_PER_TURN,
      boardWindow: DEFAULT_MESSAGE_BOARD_WINDOW,
      check: { model: DEFAULT_LOOP_CHECK_MODEL },
      resolveSession: asGiven
    }
  );
}
