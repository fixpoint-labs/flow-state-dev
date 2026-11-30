/**
 * What a task is called wherever it is listed or headed.
 *
 * A task's `goal` is its full brief, often several paragraphs, and its
 * `title` holds only what its filer chose. A task filed without a title is
 * called by a short title derived from its goal when it is read, by this one
 * rule, so every reader and app agree on it, and tasks stored before the rule
 * existed are called the same way.
 */

/** The longest derived title, in characters, the ellipsis included. */
export const DERIVED_TITLE_MAX_LENGTH = 80;

/** The fewest words before a full stop that end a sentence, so "e.g." or "Dr." don't. */
const MIN_SENTENCE_WORDS = 3;

/**
 * A goal's short title: its first line, cut at the end of its first sentence
 * of at least three words, then, past {@link DERIVED_TITLE_MAX_LENGTH}
 * characters, at the last space before the limit, with an ellipsis.
 * `undefined` when the goal has no text to title it by.
 */
export function derivedTitle(goal: string): string | undefined {
  const firstLine = goal.trim().split("\n", 1)[0]?.trim() ?? "";
  let first = firstLine;
  for (const end of firstLine.matchAll(/[.!?](?=\s)/g)) {
    const sentence = firstLine.slice(0, end.index + 1);
    if (sentence.split(/\s+/).length >= MIN_SENTENCE_WORDS) {
      first = sentence;
      break;
    }
  }
  if (first.length === 0) return undefined;
  if (first.length <= DERIVED_TITLE_MAX_LENGTH) return first;
  const cut = first.slice(0, DERIVED_TITLE_MAX_LENGTH - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 0 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * What a task is called: its title when its filer chose one, else its goal's
 * derived title, else its goal as it is.
 */
export function taskTitle(task: { readonly title?: string | null; readonly goal: string }): string;
export function taskTitle(task: { readonly title?: string | null; readonly goal?: string | null }): string | undefined;
export function taskTitle(task: { readonly title?: string | null; readonly goal?: string | null }): string | undefined {
  if (task.title != null) return task.title;
  if (task.goal == null) return undefined;
  return derivedTitle(task.goal) ?? task.goal;
}
