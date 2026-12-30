/**
 * The writer of a run's `claude-code-loaded` line (`./loaded`): what the run
 * reported it loaded. The `init` message names the model and skills; the
 * query handle's `getContextUsage()`, asked once on `init`, names the
 * instruction files (`CLAUDE.md`) the run loaded; a `PreToolUse` callback
 * reads the effort the run's first tool reports. The line is written on
 * `init`, and once more when that effort arrives: a run that never sends
 * `init` writes none.
 *
 * The files come from `getContextUsage()`, not an `InstructionsLoaded`
 * callback: Claude Code fires that event for a session's first load only
 * when a settings file registers a hook for it, never for a callback alone.
 */
import type { ClaudeCodeLoaded } from "./loaded";
import type { ClaudeCodeQueryOptions } from "./types";

type HookCallback = (input: unknown) => Promise<Record<string, unknown>>;

/** How long `init` waits for the run's instruction files before the line goes without them. */
const MEMORY_FILES_TIMEOUT_MS = 5_000;

/** What a run's report is handed and hands back. */
export interface LoadedReport {
  /** The SDK callbacks to put in the run's query options' `hooks`. */
  readonly hooks: NonNullable<ClaudeCodeQueryOptions["hooks"]>;
  /**
   * The run's `init` message: its model and skills, and the instruction
   * files the run's query handle reports. Writes the line.
   */
  init(message: { model?: unknown; skills?: unknown }, running: unknown): Promise<void>;
}

/**
 * Open the report for one run.
 *
 * @param write Writes the line's latest value (the same key each time).
 * @param asked The effort the run was asked for, shown as asked until a tool reports one.
 */
export function openLoadedReport(write: (value: ClaudeCodeLoaded) => void, asked: string | undefined): LoadedReport {
  let started: Omit<ClaudeCodeLoaded, "effort"> | undefined;
  let reported: string | undefined;
  const emit = () => {
    if (started === undefined) return;
    const effort = reported !== undefined ? { level: reported, reported: true } : asked !== undefined ? { level: asked, reported: false } : null;
    write({ ...started, effort });
  };
  // The main thread's first tool: a sub-agent's tools may think at another level.
  const tool: HookCallback = async (input) => {
    const fields = input as { agent_id?: unknown; effort?: { level?: unknown } } | undefined;
    const level = fields?.effort?.level;
    if (reported === undefined && fields?.agent_id === undefined && typeof level === "string" && level !== "") {
      reported = level;
      emit();
    }
    return {};
  };
  return {
    hooks: { PreToolUse: [{ hooks: [tool] }] },
    async init(message, running) {
      if (started !== undefined) return;
      const skills = Array.isArray(message.skills) ? message.skills.filter((skill): skill is string => typeof skill === "string") : [];
      const model = typeof message.model === "string" && message.model !== "" ? message.model : null;
      started = { model, instructions: await memoryFilesOf(running), skills };
      emit();
    },
  };
}

/** The instruction files the run reports it loaded (`getContextUsage().memoryFiles`); none when it can't say in time. */
async function memoryFilesOf(running: unknown): Promise<string[]> {
  const ask = (running as { getContextUsage?: (options: { detail: "summary" }) => Promise<{ memoryFiles?: unknown }> }).getContextUsage;
  if (typeof ask !== "function") return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const usage = await Promise.race([
      ask.call(running, { detail: "summary" }),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), MEMORY_FILES_TIMEOUT_MS);
      }),
    ]);
    const files = Array.isArray(usage?.memoryFiles) ? (usage.memoryFiles as Array<{ path?: unknown }>) : [];
    return [...new Set(files.map((file) => file?.path).filter((path): path is string => typeof path === "string" && path !== ""))];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
