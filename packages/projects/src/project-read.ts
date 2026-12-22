/**
 * `readProject`: a project as a view opens it, its row by its address.
 * `listProjects`: the projects the caller is a member of, one line each.
 *
 * Who reads: a shared project, everyone in its organization; a private
 * project, its owner alone, since its address reaches only the caller's own
 * user scope.
 *
 * {@link readProjectAt} is the read itself: the app's `readProject` action and
 * a project coordinator's `readProject` tool (`project-coordinator.ts`) both
 * run it.
 *
 * `listProjects` reads two collections whole: the organization's projects and
 * the caller's own private ones. A shared row is kept only when the session's
 * owner is one of its `members` (`membership-gate.ts`); a private row is in the
 * caller's own user scope, so it is theirs. The rows carry no member index, so
 * the shared filter runs on the rows read.
 */

import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { PRIVATE_PROJECTS_RESOURCE, PROJECTS_RESOURCE, projectAddressSchema, projectResourceStateSchema, projectVisibilitySchema, type ProjectAddress } from "./collections";
import { isMember } from "./membership-gate";
import { projectAt, PROJECT_ENTRY_RESOURCES, type ResourcesContext } from "./project-address";

/** What reading a project takes: its address. */
export const readProjectInputSchema = z.object({ project: projectAddressSchema }).strict();

/** @see readProjectInputSchema */
export type ReadProjectInput = z.infer<typeof readProjectInputSchema>;

/** What reading a project returns. */
export const readProjectOutputSchema = z.object({
  project: projectResourceStateSchema,
  visibility: projectVisibilitySchema
});

/** @see readProjectOutputSchema */
export type ReadProjectOutput = z.infer<typeof readProjectOutputSchema>;

/**
 * Read the project at `project`: the row by its address. `no-such-project`
 * when the address names none. The calling block declares the projects.
 */
export async function readProjectAt(ctx: ResourcesContext, project: ProjectAddress): Promise<ReadProjectOutput> {
  const row = await projectAt(ctx, project);
  return { project: projectResourceStateSchema.parse(row.state), visibility: project.visibility };
}

/** Read a project. `no-such-project` when the address names none. */
export const readProject = handler({
  name: "project-read",
  inputSchema: readProjectInputSchema,
  outputSchema: readProjectOutputSchema,
  resources: PROJECT_ENTRY_RESOURCES,
  execute: (input, ctx): Promise<ReadProjectOutput> => readProjectAt(ctx, input.project)
});

/** What listing the caller's projects takes: nothing. */
export const listProjectsInputSchema = z.object({}).strict();

/** One project the caller is a member of, as `listProjects` lists it. */
export const listedProjectSchema = z.object({
  visibility: projectVisibilitySchema,
  id: z.string(),
  title: z.string(),
  /** The git remote its code lives in, or `null` for a project with no repository. */
  repository: z.string().nullable(),
  /** What the project covers, as its owner wrote it, or `null` for none. What a turn picks one by. */
  brief: z.string().nullable().optional()
});

/** What listing the caller's projects returns: shared ones first, then private, each by id. */
export const listProjectsOutputSchema = z.object({ projects: z.array(listedProjectSchema) });

/** @see listProjectsOutputSchema */
export type ListProjectsOutput = z.infer<typeof listProjectsOutputSchema>;

/** List the projects the session's owner is a member of: each one's address, title, repository and brief. */
export const listProjects = handler({
  name: "project-list",
  inputSchema: listProjectsInputSchema,
  outputSchema: listProjectsOutputSchema,
  resources: PROJECT_ENTRY_RESOURCES,
  execute: async (_input, ctx): Promise<ListProjectsOutput> => {
    const { userId } = ctx.session.identity;
    const projects: ListProjectsOutput["projects"] = [];
    for (const visibility of ["shared", "private"] as const) {
      const collection = ctx.resources[visibility === "private" ? PRIVATE_PROJECTS_RESOURCE : PROJECTS_RESOURCE];
      const listed: ListProjectsOutput["projects"] = [];
      for (const ref of await collection.list()) {
        // A malformed entry is omitted from the list. Reading it by address reports the validation error.
        const parsed = projectResourceStateSchema.safeParse(ref.state);
        if (!parsed.success) continue;
        const { id, title, repository, brief } = parsed.data;
        if (visibility === "shared" && !isMember(parsed.data, userId)) continue;
        listed.push({ visibility, id, title, repository, brief });
      }
      projects.push(...listed.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
    }
    return { projects };
  }
});
