/**
 * What a failed model call means for the next account or model in a list:
 * whether the call moves on, why (in the few words a person reads), and how
 * long the account that failed is passed over. The one reading of a provider
 * failure: whether to ask the same model again (`isRetryableError`) and the
 * error a failed turn reports (the engine's `classifyProviderError`) build on it.
 */
import type { ModelIdentity } from "@flow-state-dev/contracts";
import { asRecord } from "./as-record";

/** One model a call moved on from, as its answer records it. */
export type ModelFallback = NonNullable<ModelIdentity["fellBackFrom"]>[number];

/** Why a failed call moves on to the next entry. */
export interface MoveOn {
  /**
   * What the failure says is out: the whole `account` (no budget, a bad key,
   * no reply), this one `model` on it (not served there), or this model for
   * the moment (`busy`: rate limited, overloaded, unreachable).
   */
  kind: "account" | "model" | "busy";
  /** A fixed phrase with the status, never the provider's own text. */
  reason: string;
}

/** OpenAI's and Anthropic's codes for an account out of budget. */
const SPENT_CODE = /^(credit_balance_exhausted|insufficient_quota|organization_usage_limit_exceeded|\w*spend_limit_(exceeded|reached))$/;
/** OpenRouter's `limit_source` for a budget, not `openrouter_guardrail_rate_limit`. */
const SPENT_SOURCE = /_(budget|key_limit)$/;
/** Anthropic's 400s for a limit you set yourself and for no credit left carry no code, only these messages. */
const SPENT_MESSAGE = /^(You have reached your specified (workspace )?API usage limits|Your credit balance is too low)/;
/** OpenRouter answers a model it doesn't serve with a 400. */
const UNKNOWN_MODEL_MESSAGE = /is not a valid model ID$/;

/** The errors a failure is made of, outermost first: `cause`, and the SDK's `RetryError.lastError`. */
export function chainOf(error: unknown): Error[] {
  const chain: Error[] = [];
  let current = error;
  while (current instanceof Error && !chain.includes(current)) {
    chain.push(current);
    current = (current as { lastError?: unknown }).lastError ?? current.cause;
  }
  return chain;
}

/** The provider's error object from the response body, `{ error: { … } }` in every provider we call. */
function providerErrorOf(chain: Error[]): Record<string, unknown> {
  for (const link of chain) {
    const body = (link as { responseBody?: unknown }).responseBody;
    if (typeof body !== "string") continue;
    try {
      const error = asRecord(asRecord(JSON.parse(body))?.error);
      if (error !== undefined) return error;
    } catch {
      // Not JSON: the status alone decides.
    }
  }
  return {};
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function isSpent(status: number, body: Record<string, unknown>): boolean {
  if (status === 402) return true;
  if (status === 429) {
    return [body.code, body.type, asRecord(body.details)?.error_code].some((code) => SPENT_CODE.test(text(code)));
  }
  if (status === 403) return SPENT_SOURCE.test(text(asRecord(body.metadata)?.limit_source ?? body.limit_source));
  return status === 400 && SPENT_MESSAGE.test(text(body.message));
}

/**
 * Whether a 401 says the key is bad. OpenAI also answers 401 for a rule it
 * enforces (an address that isn't allowed, data that must stay in a region),
 * naming it in `code`, in `type`, or only in words, so just the answers known
 * to mean the key count: OpenAI's code, Anthropic's and Vercel's type with no
 * code beside it, OpenRouter's code, which is the status, and no body at all.
 */
function isBadKey(body: Record<string, unknown>): boolean {
  if (Object.keys(body).length === 0) return true;
  if (body.code === undefined || body.code === null) return body.type === "authentication_error";
  return body.code === "invalid_api_key" || body.code === 401;
}

/**
 * Whether a failed call goes to the next entry, or `undefined` when it stops
 * here: a bad request, no permission, a block or a refusal, a cancel, and any
 * error that isn't a known provider failure. Another account must not answer
 * what one refused.
 */
export function moveOnFor(error: unknown): MoveOn | undefined {
  const chain = chainOf(error);
  const named = (...names: string[]) => chain.some((link) => names.includes(link.name));

  // A list inside a list tried all of its own.
  if (chain[0] instanceof AggregateError) return { kind: "model", reason: "every model in it failed" };
  if (named("TimeoutError", "HeadersTimeoutError")) return { kind: "account", reason: "no reply" };
  if (named("AbortError")) return undefined;
  if (named("ProviderLoadError")) return { kind: "account", reason: "package failed to load" };
  if (named("AI_LoadAPIKeyError", "LoadAPIKeyError")) return { kind: "account", reason: "no key" };

  const status = chain
    .map((link) => (link as { statusCode?: unknown }).statusCode)
    .find((value): value is number => typeof value === "number");
  const retryable = chain.some((link) => (link as { isRetryable?: unknown }).isRetryable === true);
  if (status === undefined) {
    if (chain.some((link) => /Cannot connect to API|fetch failed|ECONN|ETIMEDOUT|ENOTFOUND/.test(link.message))) {
      return { kind: "busy", reason: "could not connect" };
    }
    return retryable ? { kind: "busy", reason: "unavailable" } : undefined;
  }

  const body = providerErrorOf(chain);
  if (isSpent(status, body)) return { kind: "account", reason: `out of budget (${status})` };
  if (status === 401) return isBadKey(body) ? { kind: "account", reason: "key rejected (401)" } : undefined;
  if (status === 404 || (status === 400 && UNKNOWN_MODEL_MESSAGE.test(text(body.message)))) {
    return { kind: "model", reason: `model not found (${status})` };
  }
  if (status === 429) return { kind: "busy", reason: "rate limited (429)" };
  if (status === 408 || status >= 500 || retryable) return { kind: "busy", reason: `unavailable (${status})` };
  return undefined;
}

// ---------------------------------------------------------------------------
// Rests
// ---------------------------------------------------------------------------

/** How long a spent, rejected or silent account, or a model it doesn't serve, is passed over. */
const REST_MS = 5 * 60_000;
/** How long a busy model is: long enough that a turn that moved stays moved. */
const BUSY_REST_MS = 60_000;

/** One entry's place: the account that pays, and the model asked of it. An entry with no account never rests. */
interface Place {
  account?: string;
  modelId: string;
}

/**
 * The accounts and models that failed a short while ago, so later calls pass
 * over them instead of paying for the same failure again. One per resolver:
 * the turns of an app share it.
 */
export class Rests {
  private readonly until = new Map<string, { at: number; reason: string }>();

  private keyFor(place: Place, kind: MoveOn["kind"]): string {
    return kind === "account" ? place.account! : `${place.account} ${place.modelId}`;
  }

  /** Passes `place` over for a while, after it failed the way `why` says. */
  rest(place: Place, why: MoveOn): void {
    if (place.account === undefined) return;
    const at = Date.now() + (why.kind === "busy" ? BUSY_REST_MS : REST_MS);
    this.until.set(this.keyFor(place, why.kind), { at, reason: why.reason });
  }

  /** `place` answered: it is passed over no longer. */
  clear(place: Place): void {
    if (this.until.size === 0 || place.account === undefined) return;
    this.until.delete(this.keyFor(place, "account"));
    this.until.delete(this.keyFor(place, "model"));
  }

  /** Why `place` is passed over now, or `undefined` when it isn't. */
  reasonFor(place: Place): string | undefined {
    if (place.account === undefined) return undefined;
    for (const key of [this.keyFor(place, "account"), this.keyFor(place, "model")]) {
      const rest = this.until.get(key);
      if (rest === undefined) continue;
      if (rest.at > Date.now()) return rest.reason;
      this.until.delete(key);
    }
    return undefined;
  }
}

/** Adds `entry` unless the list already says the same (a retry of one model fails twice). */
export function addFallback(list: ModelFallback[], entry: ModelFallback): void {
  if (!list.some((f) => f.model === entry.model && f.via === entry.via && f.reason === entry.reason)) list.push(entry);
}
