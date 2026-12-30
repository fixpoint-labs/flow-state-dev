// FIX-3453.
/**
 * `outsideText` on a Codex run: what its commands and MCP tools bring from
 * outside is checked, and the check's line goes back as a hook's added text,
 * which Codex puts beside the tool's output.
 *
 * Codex runs a hook a run brings only when the run also carries that hook's
 * fingerprint, so each run asks Codex for ours (`hooks/list`, on its
 * app-server) and passes that one. The repository's hooks have fingerprints
 * nobody passed, and the user's keep the trust the user gave them. Never
 * Codex's switch that skips the question: it would start the repository's too.
 *
 * A run whose hook Codex won't start goes on, and both it and the user are told.
 *
 * Not seen: Codex's own web search, which runs at OpenAI; a file a command
 * saved and the run reads later; a script that reaches outside without naming
 * `gh`, `curl` or `wget`.
 */
import { utility } from "@flow-state-dev/core";
import type { HarnessCallbackContext } from "@flow-state-dev/core/harness";
import { errorText } from "@flow-state-dev/core/helpers";
import { ALL_OWN_READS, outsideSourceOf, uncheckedReadsLine, warnBesideTool } from "@flow-state-dev/core/internal";
import { openToolHook, TOOL_HOOK_COMMAND, TOOL_HOOK_TIMEOUT_S, type ToolHookFired } from "@flow-state-dev/workspace/internal";
import { startAppServer } from "./app-server";
import { clientAppliesConfig, dottedOverrides } from "./codex-client";
import type { CodexRunClientOptions, ResolveCodexClient, ResolvedCodexClient } from "./types";
import { programOf } from "./usage";

/** What a run with `outsideText` still reads with nothing checking it. */
export const CODEX_UNCHECKED_READS: readonly string[] = ["web search"];

/** How long Codex gets to say what it will do with our hook. */
const HOOKS_LIST_MS = 10_000;

/** Our hook, as `--config` takes it. `additionalContextLimit` 0: the line is never moved out to a file. A JSON string is a TOML one. */
const HOOK_OVERRIDE = `hooks.PostToolUse=[{matcher="*",hooks=[{type="command",command=${JSON.stringify(TOOL_HOOK_COMMAND)},timeout=${TOOL_HOOK_TIMEOUT_S},additionalContextLimit=0}]}]`;

/** One run's client with the check's hook in it, what to add to its prompt, and how to let the hook go. */
export interface CheckedCodexRun {
  readonly client: ResolvedCodexClient;
  /** `undefined` when the hook is in; otherwise the line saying nothing is checked. */
  readonly told: string | undefined;
  close(): void;
}

/** Put the check's hook in one run, or say why it can't be. `client` is the run's own, built with `asked`. */
export async function checkCodexReads(run: {
  outsideText: utility.OutsideTextCheck;
  ctx: HarnessCallbackContext;
  client: ResolvedCodexClient;
  asked: CodexRunClientOptions | undefined;
  workingDirectory: string | undefined;
  resolveCodexClient: ResolveCodexClient;
}): Promise<CheckedCodexRun> {
  const { outsideText, ctx, client, asked } = run;
  const hook = await openToolHook((fired) => warningFor(fired, outsideText, ctx));
  try {
    const trust = await trustOverride(client, run.workingDirectory ?? process.cwd(), ctx.signal);
    const more: CodexRunClientOptions = { ...asked, configOverrides: [...(asked?.configOverrides ?? []), HOOK_OVERRIDE, trust], env: hook.env };
    const hooked = await run.resolveCodexClient(ctx, more);
    if (!clientAppliesConfig(hooked, more)) throw new Error("the host's `resolveCodexClient` returned a client not built with the hook");
    return { client: hooked, told: undefined, close: () => hook.close() };
  } catch (error) {
    hook.close();
    if (ctx.signal?.aborted) throw ctx.signal.reason;
    utility.noteOutsideText(ctx, { source: "Codex's commands and MCP tools" }, { verdict: "unchecked", error: errorText(error).slice(0, 200) });
    return { client, told: uncheckedReadsLine(ALL_OWN_READS), close: () => undefined };
  }
}

/** The text to add beside what a tool returned. */
async function warningFor(fired: ToolHookFired, outsideText: utility.OutsideTextCheck, ctx: HarnessCallbackContext): Promise<string | undefined> {
  const tool = fired.tool_name ?? "";
  // A file edit carries its patch as `command`.
  const source = outsideSourceOf(tool, { mcp: tool.startsWith("mcp__"), command: tool === "Bash" ? fired.tool_input?.command : undefined });
  return source === undefined ? undefined : warnBesideTool(outsideText, { tool, source, text: utility.wordsOf(fired.tool_response) }, ctx);
}

/** A hook `hooks/list` names, as far as this reads it. */
interface ListedHook {
  key?: unknown;
  command?: unknown;
  source?: unknown;
  enabled?: unknown;
  currentHash?: unknown;
}

/**
 * The `--config` line that vouches for our hook in a run of `client`'s in
 * `cwd`. Asked with the client's own settings, since they can switch hooks off.
 *
 * @throws When Codex wouldn't start the hook, or doesn't say.
 */
async function trustOverride(client: ResolvedCodexClient, cwd: string, signal: AbortSignal | undefined): Promise<string> {
  const exec = (client as { exec?: { envOverride?: Record<string, string>; configOverrides?: Record<string, unknown>; rawConfigOverrides?: string[] } }).exec;
  const session = startAppServer(programOf(client), exec?.envOverride ?? (process.env as Record<string, string>), [
    ...dottedOverrides(exec?.configOverrides ?? {}),
    ...(exec?.rawConfigOverrides ?? []),
    HOOK_OVERRIDE,
  ]);
  const timer = setTimeout(() => session.stop("Codex didn't say whether it runs the hook that checks it"), HOOKS_LIST_MS);
  const onAbort = () => session.stop("The run was stopped");
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    await session.request("initialize", { clientInfo: { name: "flow-state-dev", title: null, version: "0" }, capabilities: null });
    session.notify("initialized");
    const listed = (await session.request("hooks/list", { cwds: [cwd] })) as { data?: Array<{ hooks?: ListedHook[] }> };
    const ours = listed.data?.[0]?.hooks?.find((one) => one.source === "sessionFlags" && one.command === TOOL_HOOK_COMMAND);
    if (ours?.enabled !== true || typeof ours.key !== "string" || typeof ours.currentHash !== "string") throw new Error("Codex won't run the hook that checks it");
    return `hooks.state={${JSON.stringify(ours.key)}={trusted_hash=${JSON.stringify(ours.currentHash)}}}`;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    session.stop("done");
  }
}
