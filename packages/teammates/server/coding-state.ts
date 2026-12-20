/**
 * Whether Teammates codes, resolved once at start: on, in the repository that holds the folder, or
 * off with a reason and what to do. Off by the `coding` setting (or `TEAMMATES_CODING`), when git
 * isn't installed or doesn't run, or when no repository holds the folder. Neither of the last two
 * stops the team: it starts and talks with coding off. The checks are the app kit's
 * (`folderRepository`), so the refusals that protect a folder (a `.git` above it with no git, the
 * home repository, another user's) stay refusals.
 *
 * The start banner, `init`, `doctor` and the host read this one answer; which agent a coding task
 * runs on is the harness kit's to say.
 */
import { folderRepository, kitSettings, resolveTrust } from "@flow-state-dev/app/host";
import { teammates } from "../kit.mts";
import { resolveSettings, type ResolvedSettings, type TeammatesConfig } from "./kit.ts";

/**
 * Coding on, in `repository`; or off, saying why (`reason`, a clause) and what to do (`remedy`, a
 * sentence). Off still names the repository that holds the folder when there is one, for the tools
 * that only read it.
 */
export type CodingState =
  | { readonly on: true; readonly repository: string }
  | { readonly on: false; readonly repository: string | null; readonly reason: string; readonly remedy: string };

/**
 * The coding state of `workingRoot` under `settings` (`resolveSettings`'s, its `coding` and what pins it).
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
      remedy: pinned ? "TEAMMATES_CODING pins it: unset it where Teammates starts, and restart." : "Set teammates.coding to true in Settings, and restart.",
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

/**
 * {@link codingState} for `workingRoot` under its own settings (the person's, then the folder's once
 * trusted) and the `TEAMMATES_*` variables in `launchEnv`, for what runs before the server is built:
 * the start banner, `init` and `doctor`. Settings that don't read count as unset: `start` refuses
 * them, and says why, on its own.
 *
 * @throws What {@link codingState} throws; VariableError when a `TEAMMATES_*` variable isn't valid.
 */
export async function folderCodingState(workingRoot: string, launchEnv: Readonly<Record<string, string | undefined>>): Promise<CodingState> {
  let settings: TeammatesConfig = {};
  try {
    settings = await kitSettings(teammates).read({ workingRoot, trust: await resolveTrust(workingRoot, [teammates]) });
  } catch {
    // Unread: the defaults, under the variables.
  }
  return codingState(workingRoot, resolveSettings(settings, launchEnv));
}
