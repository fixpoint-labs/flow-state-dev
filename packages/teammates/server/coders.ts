/**
 * What a teammate is told of its coders, the workers on its delegate list that run coding tasks,
 * each on its own coding agent: which there are, the one it prefers (`preferredCoder`), and the
 * order it chooses in. Advice, read each turn: the list is what the board enforces. A teammate with
 * no coder on its list is told nothing.
 */
import { defineMixin } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { CODER_FLOW } from "@flow-state-dev/harness-manager/kit";
import { workerConfigOf, type WorkerInstallation } from "@flow-state-dev/workforce";
import { readRosterEntries, turnDelegates } from "@flow-state-dev/workforce/internal";
import { harnessName } from "../src/lib/harness-name.ts";

/** The one coder the team had before it had one per coding agent. */
export const OLD_CODER = "teammates.coder";
/** The team's own coders, one per coding agent (`workforce/teams/teammates/workers/`). */
export const BUILT_IN_CODERS: readonly string[] = ["teammates.claude-code", "teammates.codex", "teammates.cursor"];

/** The line on every teammate's prompt, the team's and the ones the user hires, reading the roster off `installation`. */
export function codersMixin(installation: () => WorkerInstallation | undefined) {
  const coders = async (_input: unknown, ctx: BlockContext): Promise<Record<string, string>> => {
    const on = installation();
    if (on === undefined) return {};
    const listed = new Set((await turnDelegates(on, ctx)).map((record) => record.worker));
    const roster = await readRosterEntries(ctx as never, on);
    // A coder saved before one had to name its coding agent runs nothing, so it is not offered.
    const mine = roster.filter((worker) => worker.flow === CODER_FLOW && listed.has(worker.id) && typeof worker.settings.harness === "string");
    const gone = listed.has(OLD_CODER) && !roster.some((worker) => worker.id === OLD_CODER);
    const lines = [
      ...(gone ? [`${OLD_CODER} is gone from the roster: file nothing for it. Each coding agent is its own coder now: ${BUILT_IN_CODERS.join(", ")}. The user ticks the ones you may use in Edit teammate.`] : []),
      ...(mine.length === 0 ? [] : [`Your coders, each running coding tasks on its own coding agent:`, ...mine.map((worker) => `- ${worker.name ?? worker.id} (${worker.id}), on ${harnessName(String(worker.settings.harness))}`), orderOf(mine.map((worker) => worker.id), workerConfigOf(ctx).preferredCoder)]),
    ];
    return lines.length === 0 ? {} : { coders: lines.join("\n") };
  };
  return defineMixin({ name: "teammates:coders", presets: { context: { context: [coders] }, default: ["context"] } });
}

/** How a coder is chosen: the one named, `preferred` when it is on the list, the only one ready, else the user is asked. */
function orderOf(ids: readonly string[], preferred: unknown): string {
  const settled = typeof preferred === "string" && ids.includes(preferred) ? preferred : undefined;
  const otherwise =
    settled === undefined
      ? "When they name none and just one of these can run here, it goes to that one. When they name none and several can, file nothing: ask the user which, naming the ones that can."
      : `When they name none, it goes to your preferred coder, ${settled}, without asking.`;
  return `A coding task's assignee is one of these. When the user names a coder or a coding agent, it goes to that one. ${otherwise} When the one it goes to can't run here, file nothing for another: say what to run to set it up.`;
}
