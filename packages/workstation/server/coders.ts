/**
 * What a teammate is told of its coders, the workers on its delegate list that run coding tasks,
 * each on its own coding agent: which there are, the one it prefers (`preferredCoder`), the
 * order it chooses in, where a task works and lands when it doesn't say, and whether to say how much a
 * task takes. Advice, read each turn: the list is what the board enforces. A teammate with
 * no coder on its list is told nothing.
 */
import { defineMixin } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { CODER_FLOW, type LandOn, type ModelsByHarness, type WorkDestination } from "@flow-state-dev/harness-manager/kit";
import { turnDelegates, workerConfigOf, type WorkerInstallation } from "@flow-state-dev/workforce";
import { harnessName } from "../src/lib/harness-name.ts";

/** The one coder the team had before it had one per coding agent. */
export const OLD_CODER = "teammates.coder";
/** The team's own coders, one per coding agent (`workforce/teams/teammates/workers/`). */
export const BUILT_IN_CODERS: readonly string[] = ["teammates.claude-code", "teammates.codex", "teammates.cursor"];

/** The line on every teammate's prompt, the team's and the ones the user hires, reading the roster off `installation`. */
export function codersMixin(installation: () => WorkerInstallation | undefined, destination: WorkDestination, models: ModelsByHarness = {}) {
  const coders = async (_input: unknown, ctx: BlockContext): Promise<Record<string, string>> => {
    const on = installation();
    if (on === undefined) return {};
    const listed = await turnDelegates(on, ctx);
    // A coder saved before one had to name its coding agent runs nothing, so it is not offered.
    const mine = listed.flatMap(({ entry }) => (entry?.flow === CODER_FLOW && typeof entry.settings.harness === "string" ? [entry] : []));
    const gone = listed.some(({ worker, entry }) => worker === OLD_CODER && entry === undefined);
    const lines = [
      ...(gone ? [`${OLD_CODER} is gone from the roster: file nothing for it. Each coding agent is its own coder now: ${BUILT_IN_CODERS.join(", ")}. The user ticks the ones you may use in Edit teammate.`] : []),
      ...(mine.length === 0 ? [] : [`Your coders, each running coding tasks on its own coding agent:`, ...mine.map((worker) => `- ${worker.name ?? worker.id} (${worker.id}), on ${harnessName(String(worker.settings.harness))}`), orderOf(mine.map((worker) => worker.id), workerConfigOf(ctx).preferredCoder), destinationOf(destination), ...(mine.some((worker) => choosesByComplexity(models[String(worker.settings.harness)])) ? [COMPLEXITY] : [])]),
    ];
    return lines.length === 0 ? {} : { coders: lines.join("\n") };
  };
  return defineMixin({ name: "workstation:coders", presets: { context: { context: [coders] }, default: ["context"] } });
}

const choosesByComplexity = (chosen: ModelsByHarness[string]) => chosen?.simple !== undefined || chosen?.complex !== undefined;
/** Said only where the user chose a model for simple or for complex tasks: elsewhere it would change nothing. */
const COMPLEXITY = `The user chose which models simple and complex coding tasks run on. Set input.complexity to "simple" for a small change you can describe in full, in a place or two, and to "complex" for one that takes design, reaches across many files, or is hard to get right. Leave it out when neither clearly fits: the task runs on its coder's default model.`;

/** Where a coding task works and lands, and the model it runs on, when it doesn't say, as the host is given it. */
export interface CodingPlaceOptions {
  /** Where it works (`workstation.codingWorkIn`). Default `worktree`. */
  codingWorkIn?: WorkDestination["workIn"];
  /** Where a worktree task's commits go (`workstation.codingLandOn`). Default `pull-request`. */
  codingLandOn?: LandOn;
  /** The models each coding agent runs tasks on (`workstation.codingModels`). Default each agent's own. */
  codingModels?: ModelsByHarness;
}

/** The place `options` names, with the defaults for what it leaves out. */
export function codingPlaceOf(options: CodingPlaceOptions): WorkDestination {
  return { workIn: options.codingWorkIn ?? "worktree", landOn: options.codingLandOn ?? "pull-request" };
}

/** Where a coding task works and lands when it doesn't say, so a teammate names either only when the user wants another. */
function destinationOf({ workIn, landOn }: WorkDestination): string {
  const lands = landOn === "pull-request" ? "a new pull request is opened when it finishes" : "its commits stay on its local branch";
  const unsaid = workIn === "worktree" ? `in a worktree of its own, and ${lands}` : "in the user's current branch, where its commits stay";
  const inWorktree = workIn === "worktree" ? "" : ` One filed in a worktree works on a branch of its own, and ${lands}.`;
  return `A coding task that says nothing else works ${unsaid}.${inWorktree} Set its workIn, landOn or pullRequest only when the user asks for another place, or the work belongs on an open pull request. A task you file for a wider place than that waits for the user's yes before it starts: their current branch, a pull request where work isn't sent to one, or a pull request they didn't open. Say it is waiting for them.`;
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
