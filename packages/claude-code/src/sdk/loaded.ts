/**
 * What a Claude Code run loaded, as the run itself reported it: one keyed
 * `data` line per run, under {@link CLAUDE_CODE_LOADED}. `claudeCodeAgent`
 * writes it; a host that wants it drawn registers a renderer for the data
 * type and reads the value with {@link readClaudeCodeLoaded}.
 *
 * Import-free, so a browser bundle reads it from
 * `@flow-state-dev/claude-code/browser` without the package root.
 */

/** The data type of the line. */
export const CLAUDE_CODE_LOADED = "claude-code-loaded";

/** The line's value. Every field is what the run reported, never the options it was handed. */
export interface ClaudeCodeLoaded {
  /** The model the run uses, from the SDK's `init` message; `null` when it named none. */
  readonly model: string | null;
  /** Each instructions file (`CLAUDE.md`) the run loaded, by path, in the order it loaded them. */
  readonly instructions: readonly string[];
  /** The skills the run can use, by name, from `init`. */
  readonly skills: readonly string[];
  /**
   * The effort the run thinks at: the level its first tool reported, or,
   * until one does, the level it was asked for (`reported: false`). `null` when
   * none was asked and none reported.
   */
  readonly effort: { readonly level: string; readonly reported: boolean } | null;
}

const strings = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string") ? (value as string[]) : undefined;

/**
 * A line's value as {@link ClaudeCodeLoaded}, or `undefined` when it isn't one.
 *
 * @param value A `claude-code-loaded` data item's `value`.
 */
export function readClaudeCodeLoaded(value: unknown): ClaudeCodeLoaded | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const fields = value as Record<string, unknown>;
  const instructions = strings(fields.instructions);
  const skills = strings(fields.skills);
  const model = fields.model;
  if (instructions === undefined || skills === undefined || (model !== null && typeof model !== "string")) return undefined;
  const effort = fields.effort as { level?: unknown; reported?: unknown } | null | undefined;
  const readEffort =
    effort !== null && typeof effort === "object" && typeof effort.level === "string" && typeof effort.reported === "boolean"
      ? { level: effort.level, reported: effort.reported }
      : null;
  return { model, instructions, skills, effort: readEffort };
}
