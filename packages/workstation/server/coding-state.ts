/**
 * Whether Workstation codes, resolved once at start: on, in the repository that holds the folder, or
 * off with a reason and what to do. Off by the `coding` setting (or `WORKSTATION_CODING`), when git
 * isn't installed or doesn't run, or when no repository holds the folder. Neither of the last two
 * stops the team: it starts and talks with coding off. The checks are the app kit's
 * (`folderRepository`), so the refusals that protect a folder (a `.git` above it with no git, the
 * home repository, another user's) stay refusals.
 *
 * The start banner, `init`, `doctor` and the host read this one answer; which agent a coding task
 * runs on is the harness kit's to say.
 */
import { folderRepository } from "@flow-state-dev/app/host";
import type { ResolvedSettings } from "./kit.ts";

/**
 * Coding on, in `repository`; or off, saying why (`reason`, a clause) and what to do (`remedy`, a
 * sentence). Off still names the repository that holds the folder when there is one, for the tools
 * that only read it.
 */
export type CodingState =
  | { readonly on: true; readonly repository: string }
  | { readonly on: false; readonly repository: string | null; readonly reason: string; readonly remedy: string };

/**
 * The coding state of `workingRoot` under `settings` (its `coding` and what pins it).
 *
 * @throws AppHostError what `folderRepository` refuses: a `.git` at or above the folder when git
 *   doesn't run, a folder in the home repository, a repository another user owns, git that can't answer.
 */
export async function codingState(workingRoot: string, settings: Pick<ResolvedSettings, "coding" | "pinned">): Promise<CodingState> {
  const found = await folderRepository(workingRoot);
  const repository = found.gitRuns ? (found.top ?? null) : null;
  if (!settings.coding) {
    const pinned = settings.pinned.some(({ setting }) => setting === "coding");
    return {
      on: false,
      repository,
      reason: "the coding setting is off",
      remedy: pinned ? "WORKSTATION_CODING pins it: unset it where Workstation starts, and restart." : "Set workstation.coding to true in Settings, and restart.",
    };
  }
  if (!found.gitRuns) return { on: false, repository: null, reason: "git isn't installed", remedy: "Install it (on a Mac: xcode-select --install) and restart." };
  if (repository === null) return { on: false, repository: null, reason: `no git repository holds ${workingRoot}`, remedy: `Make one (git init ${workingRoot}) and restart.` };
  return { on: true, repository };
}

/** The line the start banner, `init` and the host print when coding is off; `undefined` when it is on. */
export function codingOffLine(state: CodingState): string | undefined {
  return state.on ? undefined : `Coding is off: ${state.reason}. ${state.remedy}`;
}
