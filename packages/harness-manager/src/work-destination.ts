// FIX-2297.
/**
 * Where a coding task works and where its work goes: the two choices a task
 * makes when it is filed, frozen on its run record at its first claim. A leaf,
 * browser-safe, so a page and the server read the same words.
 */
import { z } from "zod";

/**
 * Where a run works: a `worktree` of its own, or the `current-branch`, which
 * is the repository's own checkout on whatever branch is checked out there,
 * where its commits stay, or a `temp-folder`, an empty folder of its own with
 * no repository, for work that changes no code.
 */
export const workInSchema = z.enum(["worktree", "current-branch", "temp-folder"]);
export type WorkIn = z.infer<typeof workInSchema>;

/**
 * Where a worktree run's commits go once it finishes: a `pull-request` (the
 * one it was started on, else a new one), or nowhere past its `local-branch`.
 */
export const landOnSchema = z.enum(["pull-request", "local-branch"]);
export type LandOn = z.infer<typeof landOnSchema>;

/** Where an app's coding tasks work and land when a task doesn't say. Never a `temp-folder`: only the task knows that it changes no code. */
export const workDestinationSchema = z.object({ workIn: workInSchema.exclude(["temp-folder"]), landOn: landOnSchema }).strict();
export type WorkDestination = z.infer<typeof workDestinationSchema>;

/**
 * Where a task filed with `input` works and lands, over the app's `defaults`.
 * A pull request to work on settles both; in the current branch the commits
 * are already where they go, and in a temp folder there are none, so neither has a `landOn`. An app with no
 * `defaults` settles neither: a worktree, and a review asks.
 */
export function workDestinationOf(
  input: { readonly workIn?: WorkIn; readonly landOn?: LandOn; readonly pullRequest?: number },
  defaults: WorkDestination | undefined,
): { workIn: WorkIn | null; landOn: LandOn | null } {
  if (defaults === undefined) return { workIn: null, landOn: null };
  if (input.pullRequest !== undefined) return { workIn: "worktree", landOn: "pull-request" };
  // A task that names where its commits land asked for a branch of its own.
  const workIn = input.workIn ?? (input.landOn === undefined ? defaults.workIn : "worktree");
  return { workIn, landOn: workIn !== "worktree" ? null : (input.landOn ?? defaults.landOn) };
}

// FIX-3458 ER-1.
/**
 * The place `input` asks for when it is wider than the app's own: the user's
 * current branch, or a pull request, where a task that says nothing goes to
 * neither. `undefined` for the default place, for a local branch, which only
 * this machine sees, and in an app that sets no default.
 */
export function widerPlace(
  input: Parameters<typeof workDestinationOf>[0],
  defaults: WorkDestination | undefined,
): "current-branch" | "pull-request" | undefined {
  const placeOf = (asked: typeof input) => {
    const { workIn, landOn } = workDestinationOf(asked, defaults);
    return workIn === "current-branch" ? workIn : landOn;
  };
  const place = placeOf(input);
  return place === null || place === "local-branch" || place === placeOf({}) ? undefined : place;
}

/** Why `input` can't say where its work goes, or `undefined` when it can. */
export function workDestinationProblem(
  input: { readonly workIn?: WorkIn; readonly landOn?: LandOn; readonly pullRequest?: number },
  defaults: WorkDestination | undefined,
): { code: string; text: string } | undefined {
  if (defaults === undefined) {
    if (input.workIn === undefined && input.landOn === undefined) return undefined;
    return { code: "destination_refused", text: "this app doesn't let a coding task choose where it works or lands. Leave out workIn and landOn." };
  }
  if (input.workIn === "temp-folder" && (input.pullRequest !== undefined || input.landOn !== undefined)) {
    const other = input.pullRequest !== undefined ? "pullRequest" : "landOn";
    return {
      code: "destination_conflict",
      text: `a task in a temp folder changes no code, so it takes no ${other}. Leave out ${other}, or file it with workIn "worktree".`,
    };
  }
  if (input.workIn === "current-branch" && (input.pullRequest !== undefined || input.landOn !== undefined)) {
    const other = input.pullRequest !== undefined ? "pullRequest" : "landOn";
    return {
      code: "destination_conflict",
      text: `a task in the current branch leaves its commits on that branch, so it takes no ${other}. Leave out ${other}, or file it with workIn "worktree".`,
    };
  }
  if (input.pullRequest !== undefined && input.landOn === "local-branch") {
    return { code: "destination_conflict", text: 'work on a pull request is pushed to it. Leave out landOn, or leave out pullRequest to keep the work on a local branch.' };
  }
  return undefined;
}
