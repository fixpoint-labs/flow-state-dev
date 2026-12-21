// FIX-1793 S5.
/**
 * A user's project coordinator: a session of the standard
 * coordinator worker the installation names, linked to one project when it is
 * created (its readonly `projectId`), one per user per project. It is the
 * user's conversation about that project; its delegates are any
 * coordinator's, the defaults its worker's file names.
 *
 * **What it reads.** The project it is linked to, through its `readProject`
 * tool ({@link projectCoordinatorTools}), which an app puts in its agent
 * catalog and the coordinator's file names in its `tools:`.
 */
import { defineView, handler, type ViewDefinition } from "@flow-state-dev/core";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";
import { PROJECT_STATE_KEY } from "../workers/keys";
import type { ProjectAddress } from "./collections";
import { PROJECT_ENTRY_RESOURCES } from "./project-address";
import { readProjectAt, readProjectOutputSchema } from "./project-read";
import { parseProjectRef } from "./project-ref";
import { ProjectRefusedError } from "./project-refusal";

/** The project a session is linked to by its readonly `projectId`, or `undefined`. */
export function linkedProjectOf(state: unknown): ProjectAddress | undefined {
  const ref = (state as Record<string, unknown> | undefined)?.[PROJECT_STATE_KEY];
  return typeof ref === "string" ? parseProjectRef(ref) : undefined;
}

/**
 * The project a project write acts on: the one it names, or, left out, the
 * one its conversation is linked to. A conversation linked to a project
 * writes only that project, so a project coordinator never changes another.
 *
 * @param doing What the write does, for its refusals, such as "change its brief".
 * @throws `no-such-project` when it names none and is linked to none; `other-project` when it names another.
 */
export function projectOfWrite(state: unknown, named: ProjectAddress | undefined, doing: string): ProjectAddress {
  const linked = linkedProjectOf(state);
  if (named === undefined) {
    if (linked === undefined) throw new ProjectRefusedError("no-such-project", `name the project to ${doing} in.`);
    return linked;
  }
  if (linked !== undefined && (linked.visibility !== named.visibility || linked.id !== named.id)) {
    throw new ProjectRefusedError(
      "other-project",
      `this conversation is project "${linked.id}"'s; it may ${doing} only there, not in "${named.id}".`
    );
  }
  return named;
}

/** A project coordinator's `readProject` tool: the project its session is linked to. */
const readLinkedProject = handler({
  name: "readProject",
  description:
    "Read the project this conversation is about: its title, brief, members and repository. Answer what the " +
    "project is from this, never from memory.",
  inputSchema: z.object({}).strict(),
  outputSchema: readProjectOutputSchema,
  resources: PROJECT_ENTRY_RESOURCES,
  execute: async (_input, ctx) => {
    const project = linkedProjectOf(ctx.session.state);
    if (project === undefined) {
      throw new ProjectRefusedError("no-such-project", "this conversation is linked to no project.");
    }
    return readProjectAt(ctx, project);
  }
});

/**
 * The tools a project coordinator's file can name, by key: put them in the
 * agent catalog the coordinator flow is built with
 * (`defineCoordinatorFlow({ agent: { catalog } })`), and list `readProject`
 * in the project coordinator's `tools:`.
 */
export const projectCoordinatorTools = { readProject: readLinkedProject } as const;

// FIX-2775 D3.
/** What the project setup view answers: the worker each user's project coordinator runs as, or `null`. */
export const projectSetupOutputSchema = z.object({ projectCoordinator: z.string().nullable() });

/** @see projectSetupOutputSchema */
export type ProjectSetup = z.infer<typeof projectSetupOutputSchema>;

const projectSetupInputSchema = z.object({}).strict();

/** The project setup as a view, as `defineProjectBlocks` builds it. */
export type ProjectSetupView = ViewDefinition<
  BlockDefinition<typeof projectSetupInputSchema, typeof projectSetupOutputSchema>,
  "user"
>;

// FIX-2775 D3.
/**
 * The project setup as a user-scope view, read with no session: the worker
 * each user's project coordinator runs as (an installation's
 * `projectCoordinator()?.worker`), or `null` when the host names none. The
 * host's configuration, the same for every caller, asked on each read; it
 * reads no resource, so its answer names no topic.
 *
 * @param projectCoordinator The host's answer. Absent: `null`.
 */
export function defineProjectSetupView(projectCoordinator?: () => string | null): ProjectSetupView {
  return defineView({
    scope: "user",
    description: "Name this host's project setup: the worker each user's project coordinator runs as, or null when it has none.",
    block: handler({
      name: "project-setup",
      inputSchema: projectSetupInputSchema,
      outputSchema: projectSetupOutputSchema,
      execute: (): ProjectSetup => ({ projectCoordinator: projectCoordinator?.() ?? null })
    })
  }) as ProjectSetupView;
}
