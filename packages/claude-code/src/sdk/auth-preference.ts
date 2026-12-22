/**
 * Which credential a Claude Code process signs in with when the server holds
 * both an `ANTHROPIC_API_KEY` and a `claude` sign-in: `FSD_CLAUDE_CODE_AUTH`.
 *
 * Claude Code always takes a key it finds in its environment over a sign-in,
 * so a server that keeps a key for calling models directly would bill every
 * harness run to that key. The setting decides whether the key reaches the
 * harness at all:
 *
 * - `api-key` (default): the key is passed when set, so it wins.
 * - `prefer-login`: the key is dropped when Claude Code finds a sign-in
 *   without it, and passed when it finds none. Asked once per environment per
 *   process (about half a second), so a `claude` sign-in made after the server
 *   started is seen on restart.
 * - `login-only`: the key is never passed; a run with no sign-in fails to
 *   sign in rather than fall back to the key.
 *
 * Applied wherever a Claude Code process starts (a run, the account probe, the
 * model list), so readiness reports the account the run will use.
 */
import { queryClaudeCodeAccount } from "./account-query";
import type { ClaudeCodeSdkImporter } from "./sdk-client";

/** The values of {@link CLAUDE_CODE_AUTH_VAR}. */
export type ClaudeCodeAuthPreference = "api-key" | "prefer-login" | "login-only";

/** The server variable that sets {@link ClaudeCodeAuthPreference}. */
export const CLAUDE_CODE_AUTH_VAR = "FSD_CLAUDE_CODE_AUTH";

const PREFERENCES: readonly ClaudeCodeAuthPreference[] = ["api-key", "prefer-login", "login-only"];
const KEY = "ANTHROPIC_API_KEY";

/**
 * Read {@link CLAUDE_CODE_AUTH_VAR}.
 *
 * @param source Where to read it. Default: the server's `process.env`.
 * @param fallback What an unset or empty variable reads as: the host's own default. Default `api-key`.
 * @returns The preference; `fallback` when unset or empty.
 * @throws When it is set to anything else, so a typo never silently bills the key.
 */
export function readClaudeCodeAuthPreference(
  source: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
  fallback: ClaudeCodeAuthPreference = "api-key",
): ClaudeCodeAuthPreference {
  const raw = source[CLAUDE_CODE_AUTH_VAR]?.trim();
  if (raw === undefined || raw === "") return fallback;
  if ((PREFERENCES as readonly string[]).includes(raw)) return raw as ClaudeCodeAuthPreference;
  throw new Error(`${CLAUDE_CODE_AUTH_VAR}="${raw}" is not one of: ${PREFERENCES.join(", ")}`);
}

/** Options for {@link applyClaudeCodeAuthPreference}. */
export interface ApplyClaudeCodeAuthPreferenceOptions {
  /** Default: {@link readClaudeCodeAuthPreference}`()`, with {@link defaultPreference} for an unset variable. */
  preference?: ClaudeCodeAuthPreference;
  /**
   * The host's preference when {@link CLAUDE_CODE_AUTH_VAR} is unset; an
   * explicit value in the server's environment always wins. Default `api-key`.
   */
  defaultPreference?: ClaudeCodeAuthPreference;
  /**
   * Whether Claude Code finds a sign-in in this key-less environment, for
   * `prefer-login`. `undefined` means it could not tell, and the key is kept.
   * Default: the account probe. A seam for tests.
   */
  hasLogin?: (env: Record<string, string>, signal?: AbortSignal) => Promise<boolean | undefined>;
  /** How the probe loads the SDK. A seam for tests. */
  importSdk?: ClaudeCodeSdkImporter;
  /**
   * This caller's stop. It stops this caller's wait: the key is kept. The login probe is shared by
   * every caller asking about the same environment, so it is stopped, closing the Claude Code it
   * started, only once every caller waiting on it has stopped. A caller with no signal keeps it
   * running. A stopped probe is not remembered.
   */
  signal?: AbortSignal;
}

/** One login probe, shared by the callers asking about one key-less environment. */
interface LoginProbe {
  readonly answer: Promise<boolean | undefined>;
  readonly stop: AbortController;
  /** Callers waiting with a signal that hasn't aborted. */
  waiting: number;
  /** A caller with no signal waits too: the probe is then never stopped. */
  unstoppable: boolean;
}

/** `prefer-login` answers by key-less environment, for the life of the process. */
const loginFound = new Map<string, LoginProbe>();

/**
 * The environment a Claude Code process starts with, under the preference.
 *
 * @param env The environment it would start with.
 * @returns `env` itself when the key stays, else a copy without `ANTHROPIC_API_KEY`.
 */
export async function applyClaudeCodeAuthPreference<E extends Record<string, string | undefined>>(
  env: E,
  options: ApplyClaudeCodeAuthPreferenceOptions = {},
): Promise<E> {
  if (!Object.hasOwn(env, KEY)) return env;
  const preference = options.preference ?? readClaudeCodeAuthPreference(undefined, options.defaultPreference);
  if (preference === "api-key") return env;
  const { [KEY]: _key, ...rest } = env;
  const withoutKey = rest as E;
  if (preference === "login-only") return withoutKey;
  // Already stopped: no answer is waited for, so no probe is started that nobody would stop.
  if (options.signal?.aborted === true) return env;

  const hasLogin = options.hasLogin ?? ((e: Record<string, string>, signal: AbortSignal) => probeLogin(e, options.importSdk, signal));
  const cacheKey = JSON.stringify(Object.entries(withoutKey).sort(([a], [b]) => a.localeCompare(b)));
  let probe = loginFound.get(cacheKey);
  if (probe === undefined) {
    const probed = Object.fromEntries(Object.entries(withoutKey).filter((e): e is [string, string] => typeof e[1] === "string"));
    const stop = new AbortController();
    const started: LoginProbe = { answer: hasLogin(probed, stop.signal), stop, waiting: 0, unstoppable: false };
    probe = started;
    loginFound.set(cacheKey, started);
    // An unanswered probe is not remembered: the next start asks again.
    void started.answer.then((answer) => {
      if (answer === undefined && loginFound.get(cacheKey) === started) loginFound.delete(cacheKey);
    });
  }
  const signal = options.signal;
  if (signal === undefined) {
    probe.unstoppable = true;
    return (await probe.answer) === true ? withoutKey : env;
  }
  const shared = probe;
  shared.waiting += 1;
  let leave!: () => void;
  const stopped = new Promise<undefined>((resolve) => {
    leave = () => {
      shared.waiting -= 1;
      // The last caller waiting has stopped: close the probe, and forget it.
      if (shared.waiting === 0 && !shared.unstoppable) {
        if (loginFound.get(cacheKey) === shared) loginFound.delete(cacheKey);
        shared.stop.abort();
      }
      resolve(undefined);
    };
    signal.addEventListener("abort", leave, { once: true });
  });
  try {
    return (await Promise.race([shared.answer, stopped])) === true ? withoutKey : env;
  } finally {
    signal.removeEventListener("abort", leave);
  }
}

/** Forget every `prefer-login` answer. For tests. */
export function resetClaudeCodeAuthPreferenceCache(): void {
  loginFound.clear();
}

async function probeLogin(env: Record<string, string>, importSdk?: ClaudeCodeSdkImporter, signal?: AbortSignal): Promise<boolean | undefined> {
  // Asked of the key-less environment as is: the preference is not applied again.
  const probe = await queryClaudeCodeAccount({ env, ...(importSdk === undefined ? {} : { importSdk }), ...(signal === undefined ? {} : { signal }) });
  if (probe.status === "account") return true;
  if (probe.status === "none" && probe.unanswered !== true) return false;
  return undefined;
}
