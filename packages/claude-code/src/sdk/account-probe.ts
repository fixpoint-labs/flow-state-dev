/**
 * Ask Claude Code, before anything is started on it, whether it has a
 * credential to run on: `probeClaudeCodeAccount()`.
 *
 * A host that runs Claude Code calls it once at start, so a person with no
 * credential is told then rather than at their first run. It opens one
 * streaming-input `query()` whose input never yields, so no user message is
 * sent and no model turn starts, asks the SDK's `accountInfo()`, and closes.
 * About half a second on Linux.
 *
 * A sign-in is found the way the run finds it (a file under the home folder,
 * or the keychain on macOS), which is why this asks Claude Code instead of
 * checking variables. Hand it the same environment the run gets, so the two
 * see one account. It checks where a credential would come from, not that the
 * credential works: a key that is set but rejected reads as `account`.
 *
 * `checkClaudeCodeReadiness()` gives the same answer as core's neutral
 * `HarnessReadiness`, with the remedy the user follows.
 */
import type { HarnessReadiness } from "@flow-state-dev/core/harness";
import { sdkVersionReadiness, type InstalledSdkVersionReader } from "@flow-state-dev/core/internal";
import { runIdleQuery } from "./idle-query";
import { readInstalledClaudeCodeSdkVersion, TESTED_CLAUDE_CODE_SDK, type ClaudeCodeSdkImporter } from "./sdk-client";

/** What {@link probeClaudeCodeAccount} found. */
export type ClaudeCodeAccountProbe =
  /**
   * A credential source came back: the SDK's `apiKeySource`, its `tokenSource`,
   * or a sign-in (`email`, `subscriptionType`). A subscription login (the
   * keychain or `~/.claude`) is reported by the last pair alone.
   */
  | { status: "account"; apiKeySource?: string; tokenSource?: string; email?: string; subscriptionType?: string }
  /**
   * No credential source, or no answer. `reason` says which, for a message to
   * a person; `unanswered` is set when Claude Code timed out, was stopped, or
   * failed, so nothing is known about the credential.
   */
  | { status: "none"; reason: string; unanswered?: true }
  /** `@anthropic-ai/claude-agent-sdk` could not be loaded. `reason` carries the load error. */
  | { status: "sdk-missing"; reason: string };

/** Options for {@link probeClaudeCodeAccount}. */
export interface ProbeClaudeCodeAccountOptions {
  /**
   * The environment Claude Code is started with. Pass the one the run gets
   * (for example `harnessEnv({ pass })`), so a credential the run can't see
   * isn't counted.
   */
  env: Record<string, string>;
  /** How long to wait for Claude Code's answer before reading it as `none`. Default 10 000 ms. */
  timeoutMs?: number;
  /** Stops waiting and closes Claude Code when it aborts; the answer is then `none`, as on a timeout. */
  signal?: AbortSignal;
  /** How the SDK module is loaded. A seam for tests; the default imports the installed SDK. */
  importSdk?: ClaudeCodeSdkImporter;
}

/** The part of the SDK's query handle the probe uses. */
interface AccountQuery {
  accountInfo(): Promise<{ apiKeySource?: unknown; tokenSource?: unknown; email?: unknown; subscriptionType?: unknown }>;
  close?: () => void;
}

/** {@link ProbeClaudeCodeAccountOptions.timeoutMs}'s default. */
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Ask Claude Code whether it has a credential, without a model turn.
 *
 * @param options The environment to start Claude Code with, and how long to wait.
 * @returns `account` with the source(s) the SDK named, `none` with a reason,
 *   or `sdk-missing`. Never throws for any of those.
 */
export async function probeClaudeCodeAccount(options: ProbeClaudeCodeAccountOptions): Promise<ClaudeCodeAccountProbe> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const asked = await runIdleQuery<AccountQuery, Awaited<ReturnType<AccountQuery["accountInfo"]>>>(
    {
      env: options.env,
      timeoutMs,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.importSdk === undefined ? {} : { importSdk: options.importSdk }),
    },
    (handle) => handle.accountInfo(),
  );
  if (asked.status === "sdk-missing") return { status: "sdk-missing", reason: asked.reason };
  if (asked.status === "timeout") return { status: "none", reason: `Claude Code did not report an account within ${timeoutMs} ms`, unanswered: true };
  if (asked.status === "error") return { status: "none", reason: `Claude Code could not be asked for its account: ${asked.reason}`, unanswered: true };
  const info = asked.value;
  const apiKeySource = typeof info.apiKeySource === "string" && info.apiKeySource !== "none" ? info.apiKeySource : undefined;
  const tokenSource = typeof info.tokenSource === "string" && info.tokenSource !== "none" ? info.tokenSource : undefined;
  // A subscription sign-in names no key or token source: it comes back as who
  // is signed in and on what plan. "Claude API" is the no-plan label, not a sign-in.
  const email = typeof info.email === "string" && info.email !== "" ? info.email : undefined;
  const subscriptionType =
    typeof info.subscriptionType === "string" && info.subscriptionType !== "" && info.subscriptionType !== "Claude API"
      ? info.subscriptionType
      : undefined;
  if (apiKeySource === undefined && tokenSource === undefined && email === undefined && subscriptionType === undefined) {
    return { status: "none", reason: "Claude Code found no API key and no sign-in" };
  }
  return {
    status: "account",
    ...(apiKeySource === undefined ? {} : { apiKeySource }),
    ...(tokenSource === undefined ? {} : { tokenSource }),
    ...(email === undefined ? {} : { email }),
    ...(subscriptionType === undefined ? {} : { subscriptionType }),
  };
}

/** What the user does when Claude Code has no credential. */
export const CLAUDE_CODE_SIGN_IN_REMEDY = "Sign in with `claude`, or set ANTHROPIC_API_KEY";

/** Options for {@link checkClaudeCodeReadiness}: the probe's, and how the installed SDK is read. */
export interface ClaudeCodeReadinessOptions extends ProbeClaudeCodeAccountOptions {
  /**
   * Which `@anthropic-ai/claude-agent-sdk` is installed. Default: the one
   * beside this package. A seam for a host's own check and for tests; the
   * block itself always reads the installed one.
   */
  readInstalledSdkVersion?: InstalledSdkVersionReader;
}

/**
 * Whether Claude Code can run on this machine, as core's neutral readiness:
 * an installed SDK in the range this package tested, then the answer of
 * {@link probeClaudeCodeAccount}, with what to do when there is no
 * credential, or what a run signs in with when there is one. A cold start can miss the probe's window, so an unanswered
 * probe is asked once more before it counts. Never throws.
 */
export async function checkClaudeCodeReadiness(options: ClaudeCodeReadinessOptions): Promise<HarnessReadiness> {
  const version = sdkVersionReadiness(TESTED_CLAUDE_CODE_SDK, options.readInstalledSdkVersion ?? readInstalledClaudeCodeSdkVersion);
  if (version !== null) return version;
  let account = await probeClaudeCodeAccount(options);
  if (account.status === "none" && account.unanswered === true && options.signal?.aborted !== true) {
    account = await probeClaudeCodeAccount(options);
  }
  if (account.status === "account") return readyOn(account);
  if (account.status === "sdk-missing") {
    return { ready: false, reason: `The Claude Code SDK is not installed: ${account.reason}`, remedy: "Install @anthropic-ai/claude-agent-sdk" };
  }
  return account.unanswered === true
    ? { ready: false, reason: `${account.reason}, so Claude Code's sign-in is unknown`, unanswered: true }
    : { ready: false, reason: `Claude Code has no credential: ${account.reason}`, remedy: CLAUDE_CODE_SIGN_IN_REMEDY };
}

/**
 * What a run signs in with, from the account the probe found: an API key when
 * Claude Code names a key source (it takes a key over a sign-in, as a run's
 * billing reads it), else a login, with its email, or its plan when it names
 * no email. An OAuth token names neither.
 */
function readyOn(account: Extract<ClaudeCodeAccountProbe, { status: "account" }>): HarnessReadiness {
  if (account.apiKeySource !== undefined) return { ready: true, credential: "api-key" };
  const who = account.email ?? account.subscriptionType;
  return who === undefined ? { ready: true, credential: "login" } : { ready: true, credential: "login", account: who };
}
