/**
 * The short title a task gets when it is filed without one.
 *
 * A task's `goal` is its full brief, often several paragraphs. Anywhere a task
 * is listed or headed shows its title, so a task filed with no title would
 * show that whole brief. The board derives one at filing instead, from this
 * one rule, so every filing path and every app agree on it.
 */

/** The longest derived title, in characters, the ellipsis included. */
export const DERIVED_TITLE_MAX_LENGTH = 80;

/**
 * A goal's short title: its first line, cut at the first sentence's end, then
 * at {@link DERIVED_TITLE_MAX_LENGTH} characters with an ellipsis. `undefined`
 * when the goal has no text to title it by.
 */
export function derivedTitle(goal: string): string | undefined {
  const firstLine = goal.trim().split("\n", 1)[0]?.trim() ?? "";
  const sentenceEnd = /[.!?](?=\s)/.exec(firstLine);
  const first = sentenceEnd === null ? firstLine : firstLine.slice(0, sentenceEnd.index + 1);
  if (first.length === 0) return undefined;
  return first.length <= DERIVED_TITLE_MAX_LENGTH ? first : `${first.slice(0, DERIVED_TITLE_MAX_LENGTH - 1)}…`;
}

/**
 * The title a task's filer chose, or `undefined` when it has none or the board
 * derived it: a derived title only repeats the goal's first sentence, so a
 * reader that shows the goal beside it, or names something after a chosen
 * title, skips it.
 */
export function chosenTitle(task: { readonly goal: string; readonly title?: string | undefined }): string | undefined {
  return task.title === undefined || task.title === derivedTitle(task.goal) ? undefined : task.title;
}
