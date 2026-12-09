/**
 * A coding harness by the name a *Code with* pick and a run's spend
 * both use (`claude-code`, `codex`, `cursor`), as the screen names it.
 * Its own module, with no page imports, so the Mac app's first run names
 * the harnesses in the same words (`@flow-state-dev/teammates/desktop`).
 */
const HARNESS_NAME: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", cursor: "Cursor" };

/** The screen's name for a harness; one the lab doesn't know shows as it is spelled. */
export const harnessName = (harness: string) => HARNESS_NAME[harness] ?? harness;
