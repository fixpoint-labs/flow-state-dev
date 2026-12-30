/**
 * The grammar for identifiers the manager itself issues: an epic, an issue
 * key, a phase, a board collection id. The two patterns live together because
 * the single `+` between them is load-bearing. Identifiers someone else issues
 * (user ids, tenant ids) are encoded instead (`encodeSegment`).
 */

/**
 * A segment of an identifier the MANAGER issues: an epic, an issue key, a phase.
 * Letters and digits, separated by single `-` or `_`.
 *
 * - **No dots.** Segments become git refs too, and git rejects a name ending in
 *   `.` or `.lock`.
 * - **No repeated separator.** `--` is the identity delimiter, so two (issue,
 *   phase) pairs could otherwise collide on one task id, checkout and branch.
 */
export const OWNED_SEGMENT = /^[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)*$/;

/**
 * A finished identity used as ONE path segment or ref component, whole.
 * Two deliberate differences from {@link OWNED_SEGMENT}:
 *
 * - **The `+`.** A derived identity is already built and lands between `/`
 *   separators rather than inside a join, so it may carry `--`.
 * - **A single interior `.`.** A board id may carry dots (`eng.feature.work`)
 *   and is used as is, never translated, because `eng-feature-work` may be
 *   another board's id. `..` and leading or trailing dots can't be spelled.
 *
 * Git's remaining rule, no `.lock` ending, is {@link LOCK_SUFFIX}, checked
 * beside this pattern.
 */
export const DERIVED_IDENTITY = /^[A-Za-z0-9]+(?:(?:[_-]+|\.)[A-Za-z0-9]+)*$/;

/**
 * The ending a git ref component may not have, in any case: the derived
 * identity is folded to lower case before it becomes a path or a branch.
 */
export const LOCK_SUFFIX = /\.lock$/i;
