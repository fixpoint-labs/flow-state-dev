// FIX-3453; FIX-3478 replaces the private home once Cursor takes a hook directly.
/**
 * `outsideText` on a Cursor run: what its commands and MCP tools bring from
 * outside is checked, and the check's line goes back as a hook's added text,
 * which Cursor puts beside the tool's output.
 *
 * Cursor's SDK loads a hook only from a file, in the checkout or under the
 * user's home. The checkout's would start the repository's hooks too, and the
 * user's would start ours in their own Cursor. So Cursor's process, and only
 * it, is told that home is a private folder holding our hook and nothing else;
 * the commands it starts still get the user's. This leans on the SDK asking
 * `os.homedir()`, which Cursor doesn't promise: a run whose hook never starts
 * says so. For the same reason a path that starts with `~/`, in an MCP server's
 * command or a call to Cursor's own file tools, leads to the private folder.
 *
 * Not seen: Cursor's own web search and web fetch, after which it starts no
 * hook; a file a command saved and the run reads later; a script that reaches
 * outside without naming `gh`, `curl` or `wget`. A long MCP answer isn't handed
 * to the hook, so it is flagged unread.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readlink, rename, rm, symlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { utility } from "@flow-state-dev/core";
import { FLOW_STATE_DIR } from "@flow-state-dev/core/flow-state-dir";
import type { HarnessCallbackContext } from "@flow-state-dev/core/harness";
import { errorText } from "@flow-state-dev/core/helpers";
import { ALL_OWN_READS, outsideSourceOf, uncheckedReadsLine, warnBesideTool } from "@flow-state-dev/core/internal";
import { openToolHook, TOOL_HOOK_COMMAND, TOOL_HOOK_TIMEOUT_S, type ToolHookFired } from "@flow-state-dev/workspace/internal";
import { CursorAgentConfigError } from "./errors";
import type { CursorCreateOptions } from "./types";

/** What a run with `outsideText` still reads with nothing checking it. */
export const CURSOR_UNCHECKED_READS: readonly string[] = ["web search", "web fetch"];

/** Our hook, as Cursor's `hooks.json` takes it. The session's start is heard too, which shows Cursor loaded it. */
const HOOK = { command: TOOL_HOOK_COMMAND, timeout: TOOL_HOOK_TIMEOUT_S };
const HOOKS_FILE = JSON.stringify({ version: 1, hooks: { sessionStart: [HOOK], postToolUse: [HOOK], postToolUseFailure: [HOOK] } }, null, 2);

/** One run's reads being checked, or why they aren't. */
export interface CheckedCursorRun {
  /** Laid over the run's environment. */
  readonly env: Record<string, string>;
  /** The home Cursor's own process is told; `undefined` leaves the user's. */
  readonly home: string | undefined;
  /** Known before the run starts that nothing is checked: the line that tells it. */
  readonly told: string | undefined;
  /** Call on each tool result: the first with no hook heard tells the user nothing is checked. */
  onToolResult(): void;
  close(): void;
}

/** Refuse what can't be combined with `outsideText`, when the block is built. */
export function assertCheckable(agent: CursorCreateOptions | undefined, env: Record<string, string> | undefined): void {
  if (env === undefined) {
    throw new CursorAgentConfigError("cursorAgent: `outsideText` needs `env` — the check's hook is loaded from a home folder only Cursor's own process may see, and without `env` Cursor runs inside this server. Set `env`.");
  }
  if (agent?.local?.settingSources?.some((source) => source === "user" || source === "all")) {
    throw new CursorAgentConfigError("cursorAgent: `outsideText` and `agent.local.settingSources` with \"user\" or \"all\" cannot be set together — the check's hook takes the place of the user's own Cursor settings. Drop one.");
  }
  // Cursor's sandbox names the folders it guards, and reads the user's own policy, under the home it finds.
  if (agent?.local?.sandboxOptions?.enabled !== false) {
    throw new CursorAgentConfigError("cursorAgent: `outsideText` needs `agent.local.sandboxOptions: { enabled: false }` — Cursor's sandbox guards folders under the home it finds, and the check's hook gives Cursor another one.");
  }
}

/** Open the check for one run, in the environment it gets. */
export async function checkCursorReads(outsideText: utility.OutsideTextCheck, env: Record<string, string>, ctx: HarnessCallbackContext): Promise<CheckedCursorRun> {
  const unchecked = (error: string) => utility.noteOutsideText(ctx, { source: "Cursor's commands and MCP tools" }, { verdict: "unchecked", error });
  try {
    const home = await privateHome(env);
    const hook = await openToolHook((fired) => warningFor(fired, outsideText, ctx));
    let said = false;
    return {
      env: hook.env,
      home,
      told: undefined,
      onToolResult() {
        if (said || hook.heard()) return;
        said = true;
        unchecked("Cursor didn't start the hook that checks it");
      },
      close: () => hook.close(),
    };
  } catch (error) {
    unchecked(errorText(error).slice(0, 200));
    return { env: {}, home: undefined, told: uncheckedReadsLine(ALL_OWN_READS), onToolResult() {}, close() {} };
  }
}

/** The text to add beside what a tool returned. */
async function warningFor(fired: ToolHookFired, outsideText: utility.OutsideTextCheck, ctx: HarnessCallbackContext): Promise<string | undefined> {
  const tool = fired.tool_name ?? "";
  const source = outsideSourceOf(tool, { mcp: tool.startsWith("MCP:"), command: tool === "Shell" ? fired.tool_input?.command : undefined });
  if (source === undefined) return undefined;
  const answer = fired.hook_event_name === "postToolUseFailure" ? fired.error_message : parsed(fired.tool_output);
  return warnBesideTool(outsideText, { tool, source, text: emptied(answer) ? null : utility.wordsOf(answer) }, ctx);
}

/**
 * Whether an MCP tool's answer reached the hook without its text. Cursor saves
 * a long one to a file, points its model there, and hands the hook an empty
 * text. Nothing in the record tells that from a tool that answered nothing, so
 * both are flagged: an author who could pick a weaker line would write long.
 */
function emptied(answer: unknown): boolean {
  const content = (answer as { content?: unknown } | null | undefined)?.content;
  return Array.isArray(content) && content.some((part) => part?.type === "text" && part.text === "");
}

/** Cursor sends what a tool returned as JSON text. */
function parsed(output: unknown): unknown {
  try {
    return JSON.parse(output as string);
  } catch {
    return output;
  }
}

/**
 * The private home, made or put right before each run. It sits in the user's
 * own `.flow-state`, outside the temp folder and every checkout, since a
 * sandboxed run may write those. Named by the hook it holds, so two servers
 * with different ones don't write over each other's.
 *
 * Cursor keeps its agents and its stored login under home, so both lead back
 * to the user's: a run can continue an agent an unchecked one started.
 */
async function privateHome(env: Record<string, string>): Promise<string> {
  const users = (process.platform === "win32" ? env.USERPROFILE : env.HOME) || homedir();
  const home = join(users, FLOW_STATE_DIR, "cursor-hook", createHash("sha256").update(HOOKS_FILE).digest("hex").slice(0, 16));
  const cursor = join(home, ".cursor");
  await mkdir(home, { recursive: true, mode: 0o700 });
  await mkdir(cursor, { recursive: true, mode: 0o700 });
  await mkdir(join(users, ".cursor", "projects"), { recursive: true });
  for (const name of ["projects", "sdk"]) await linkTo(join(users, ".cursor", name), join(cursor, name));
  const file = join(cursor, "hooks.json");
  if ((await readFile(file, "utf8").catch(() => undefined)) !== HOOKS_FILE) {
    const next = `${file}.${randomUUID()}`;
    await writeFile(next, HOOKS_FILE, { mode: 0o600 });
    await rename(next, file);
  }
  return home;
}

/** Make `path` lead to `target`, whatever is there now. Made beside it and moved over, so runs that start together never find it gone. */
async function linkTo(target: string, path: string): Promise<void> {
  const leads = () => readlink(path).then((to) => to === target, () => false);
  if (await leads()) return;
  const next = `${path}.${randomUUID()}`;
  await symlink(target, next, "junction");
  try {
    await rename(next, path).catch(async () => {
      // A real folder is in the way, or Windows won't move over a link; another run may have put that right by now.
      if (await leads()) return;
      await rm(path, { recursive: true, force: true });
      await rename(next, path);
    });
  } finally {
    await rm(next, { force: true });
  }
}
