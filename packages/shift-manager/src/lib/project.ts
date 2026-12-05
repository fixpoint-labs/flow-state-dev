/**
 * A project as Shift Manager draws it, and the parser that reads one from the
 * projects collection. A leaf, with no hook and no connection, so the
 * snapshot's reader and the directory's reads both parse with it without
 * reaching the page's connection through `projects.ts`.
 */
import { projectResourceStateSchema } from "@flow-state-dev/workforce/browser";

/** Where a project lives: the organization's, or the user's own. */
export type ProjectVisibility = "shared" | "private";

/**
 * A project: a row of the organization's `projects` collection (shared), or of
 * the user's own (private), with where it lives. Its address is its
 * visibility and its id: a private project and a shared one can share an id.
 */
export type Project = {
  /** The row id; with the visibility, the project's address. */
  id: string;
  /** Where the row lives. */
  visibility: ProjectVisibility;
  title: string;
  /** What the project is for; its Brief tab. `null` when none was given. */
  brief: string | null;
  status: string;
  ownerUserId: string;
  /** On a shared project, who may open workstreams in it. */
  members: string[];
  /** The git remote the project's code lives in, or `null` when it has none. A row written before the field reads as none. */
  repository: string | null;
};

/**
 * A project entry, as the projects collection's browser read publishes it,
 * parsed by Workforce's own schema. One that doesn't parse (missing its id,
 * title or owner, say) is not a project anyone can address or own, and is left out.
 */
export function toProject(value: unknown, visibility: ProjectVisibility = "shared"): Project | undefined {
  const parsed = projectResourceStateSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const entry = parsed.data;
  return {
    id: entry.id,
    visibility,
    title: entry.title,
    brief: entry.brief,
    status: entry.status,
    ownerUserId: entry.ownerUserId,
    members: entry.members,
    repository: entry.repository,
  };
}

