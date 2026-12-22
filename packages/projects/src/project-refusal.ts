/**
 * The refusals a project write gives, as one error type with a
 * `reason` a caller can branch on without matching message text — the same
 * shape Workforce's other refusals use.
 */

/**
 * Why a project write was refused. Each leaves the row as it was.
 *
 * - `not-a-member`: the session's owner is not in the row's `members`.
 * - `no-such-project`: no row holds the id at that visibility. Another user's
 *   private project is not there to find, so it gets this too.
 * - `private-has-members`: a private create named someone besides its owner.
 * - `project-id-held`: another owner's row holds the id.
 * - `invalid-project-id`: the id is `unassigned`, empty, or not one path segment.
 * - `invalid-repository`: the repository is a path, starts with `-`, or carries a
 *   credential. The refusal never repeats the value.
 * - `repository-unusable`: the host's repository check (`checkRepository`)
 *   says no run could check it out on this machine: no such folder, not a git
 *   repository, a remote the host doesn't reach, or one that doesn't ignore the
 *   directory runs write to. The detail is the host's sentence, with the fix.
 * - `other-project`: a write from a conversation linked to one project
 *   named another.
 * - `invalid-mcp-server`: an MCP server is not a bare name (lowercase
 *   letters, digits and hyphens). The refusal never repeats the value.
 * - `unknown-mcp-server`: the server doesn't offer an MCP server of that name.
 */
export type ProjectRefusalReason =
  | "not-a-member"
  | "no-such-project"
  | "private-has-members"
  | "project-id-held"
  | "invalid-project-id"
  | "invalid-repository"
  | "repository-unusable"
  | "other-project"
  | "invalid-mcp-server"
  | "unknown-mcp-server"
  | "invalid-check"
  | "invalid-screenshot";

/** A project write refused on the project's own terms. */
export class ProjectRefusedError extends Error {
  readonly reason: ProjectRefusalReason;

  constructor(reason: ProjectRefusalReason, detail: string) {
    super(`${reason}: ${detail}`);
    this.name = "ProjectRefusedError";
    this.reason = reason;
  }
}
