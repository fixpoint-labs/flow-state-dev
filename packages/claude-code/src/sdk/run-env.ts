/**
 * The environment a Claude Code process starts with: `claudeCodeRunEnv()`.
 *
 * Claude Code runs on its own sign-in or its own key, `CLAUDE_CODE_API_KEY`,
 * and never on a key the app keeps for direct model calls. The `claude` program
 * reads its key as `ANTHROPIC_API_KEY` and takes one over a sign-in, so the
 * direct keys are dropped here and Claude Code's own key is put in that name.
 *
 * Applied once wherever a Claude Code process starts (a run, the account
 * probe, the model list), so readiness reports the account the run will use.
 */
import { withoutDirectApiKeys } from "@flow-state-dev/core/harness";

/** The variable that holds Claude Code's own API key. */
export const CLAUDE_CODE_KEY = "CLAUDE_CODE_API_KEY";

/** The name the `claude` program reads its key by. */
const PROGRAM_KEY = "ANTHROPIC_API_KEY";

/** The setting that once chose between the shared key and a sign-in. */
const GONE = "FSD_CLAUDE_CODE_AUTH";

const serverEnv = (): Readonly<Record<string, string | undefined>> => (typeof process !== "undefined" ? process.env : {});

/** Whether the server holds an Anthropic key for direct model calls, which Claude Code doesn't get. */
export const holdsDirectAnthropicKey = (): boolean => (serverEnv()[PROGRAM_KEY] ?? "").trim() !== "";

/** What a server that still sets `FSD_CLAUDE_CODE_AUTH` is told, or `undefined` for one that doesn't. */
export function goneAuthSetting(): { reason: string; remedy: string } | undefined {
  if ((serverEnv()[GONE] ?? "").trim() === "") return undefined;
  return { reason: `${GONE} is gone: Claude Code uses its own sign-in, or ${CLAUDE_CODE_KEY} when that is set, and never ${PROGRAM_KEY}`, remedy: `Remove ${GONE}` };
}

/**
 * `env` as the `claude` program is started with it.
 *
 * @param env The host's environment for the process, with any `CLAUDE_CODE_API_KEY` under that name.
 * @throws When the server still sets `FSD_CLAUDE_CODE_AUTH`, naming what to do instead.
 */
export function claudeCodeRunEnv<V extends string | undefined>(env: Readonly<Record<string, V>>): Record<string, V> {
  const gone = goneAuthSetting();
  if (gone !== undefined) throw new Error(`${gone.reason}. ${gone.remedy}.`);
  const { [CLAUDE_CODE_KEY]: key, ...rest } = withoutDirectApiKeys(env);
  // An empty key is no key: handed over, it would only hide the sign-in.
  return key === undefined || key.trim() === "" ? (rest as Record<string, V>) : ({ ...rest, [PROGRAM_KEY]: key } as Record<string, V>);
}
