// BP-031.
/**
 * The project a coding run works on, and the user it works for: the one
 * reader every run tool here answers from, `projectWorkspace()` (where its
 * files are), `projectMcpTools()` and `projectMcpMixin()` (which MCP servers
 * it gets), `projectChecks()` (its checks) and the source-read tools.
 *
 * **Which project is the host's to say.** A project knows its row and its
 * members, not the sessions or tasks a run is part of. So the host that runs
 * the work passes a {@link RunProjectLookup}: given a run's context, the
 * address of the project it works on, or a refusal. Workforce's is
 * `runProjectLookup` (`@flow-state-dev/workforce`), which reads the
 * conversation's project and the held task. This module then reads the
 * project at that address and checks the run's owner against its members.
 *
 * Every step reads stored, server-written data: whatever the lookup reads,
 * and the project's entry. The owner is the request's resolved user, checked
 * against the project's members on every path, never a field of the task or
 * a hand-over's payload.
 */

import type { BlockContext } from "@flow-state-dev/core/types";
import { defineMixin, type MixinRef } from "@flow-state-dev/core";
import type { RunSourceRefusal } from "@flow-state-dev/workspace";
import type { MissingCollection } from "@flow-state-dev/core/helpers";
import { projectResourceStateSchema, type ProjectAddress, type ProjectResourceState, type ProjectVisibility } from "./collections";
import { isMember } from "./membership-gate";
import { PROJECT_ENTRY_RESOURCES, PROJECT_FILE_RESOURCES, projectResourcesAt } from "./project-address";

/**
 * Which project a run works on: the port a host fills so the run tools here
 * can find a run's project without knowing the host's sessions or tasks.
 *
 * @example
 *   // A host passes Workforce's `runProjectLookup`: the conversation's project, else the held task's.
 *   localWorkspaceHost({ root, remotes, source: projectWorkspace(runProjectLookup) });
 */
export interface RunProjectLookup {
  /**
   * The address of the project the run at `ctx` works on, or a refusal naming
   * why it has none. Read from stored, server-written data only, never from a
   * prompt or a dispatch's payload.
   */
  projectOf(ctx: BlockContext): Promise<ProjectAddress | RunSourceRefusal>;
  /** The mixins whose collections `projectOf` reads. The run tools' mixins install them. */
  readonly uses: readonly MixinRef[];
}

/**
 * Why a run's project read refused, beside whatever reason the lookup gave.
 * The refusal's `message` names the project or the users.
 *
 * - `no-project`: no project at the address the lookup gave.
 * - `not-a-member`: the run's owner is not one of the project's members (for
 *   a private project, its owner).
 */
export type ProjectWorkspaceRefusalReason = "no-project" | "not-a-member";

/** The project a run works on, where it lives, and the user the run works for. */
export interface RunProject {
  readonly kind: "found";
  readonly visibility: ProjectVisibility;
  readonly project: ProjectResourceState;
  /** The run's owner: the request's resolved user, allowed on the project. */
  readonly owner: string;
}

/**
 * Find the project a run works on, or refuse.
 *
 * @param ctx The context of the block asking. It must hold the collections
 *   {@link projectWorkspaceMixin} installs for `lookup`.
 * @param lookup Which project the run works on, as the host says.
 * @returns The project, its visibility and the run's owner, or a refusal.
 */
export async function runProjectOf(ctx: BlockContext, lookup: RunProjectLookup): Promise<RunProject | RunSourceRefusal> {
  const address = await lookup.projectOf(ctx);
  if ("kind" in address) return address;
  const stored = await projectResourcesAt(ctx, address.visibility, notHeld).getOptional(address.id);
  if (stored === undefined) {
    return refused("no-project", `there is no ${address.visibility} project "${address.id}" this run can work in.`);
  }
  const project = projectResourceStateSchema.parse(stored.state);
  const owner = ctx.user?.identity?.userId;
  if (owner === undefined || !mayWorkOn(address.visibility, project, owner)) return notAMember(owner, address.id);
  return { kind: "found", visibility: address.visibility, project, owner };
}

/** One mixin per lookup, so every run tool on one lookup installs the same one. */
const mixins = new WeakMap<RunProjectLookup, MixinRef>();

/**
 * The collections a run's project read needs: the projects and the project
 * files, at both visibilities, and whatever `lookup` reads. Pass it on the
 * `uses` of the block that asks a run tool (for harness-manager,
 * `harnessManager({ uses: [projectWorkspaceMixin(lookup)] })`).
 *
 * The same declarations the project blocks install, so it meets them in one
 * flow without a conflict; the same mixin for the same lookup on every call.
 */
export function projectWorkspaceMixin(lookup: RunProjectLookup): MixinRef {
  let mixin = mixins.get(lookup);
  if (mixin === undefined) {
    mixin = defineMixin({
      name: "project-workspace",
      resources: { ...PROJECT_ENTRY_RESOURCES, ...PROJECT_FILE_RESOURCES },
      uses: [...lookup.uses]
    });
    mixins.set(lookup, mixin);
  }
  return mixin;
}

/** Whether `owner` may work on `project`: one of a shared project's members, or a private project's owner. */
export function mayWorkOn(visibility: ProjectVisibility, project: ProjectResourceState, owner: string): boolean {
  return visibility === "private" ? project.ownerUserId === owner : isMember(project, owner);
}

/** The refusal for a run whose owner may not work on the project. */
function notAMember(owner: string | undefined, projectId: string): RunSourceRefusal {
  return refused(
    "not-a-member",
    `the run's owner${owner ? ` "${owner}"` : ""} is not a member of project "${projectId}", so it may not work on its files.`
  );
}

/** A refusal answer. */
function refused(reason: ProjectWorkspaceRefusalReason, message: string): RunSourceRefusal {
  return { kind: "refused", reason, message };
}

/** A block asking for a run's project that lacks a collection: name the mixin that installs it. */
export const notHeld: MissingCollection = (accessor) =>
  `projectWorkspace: the block asking for a run's source does not hold "${accessor}". ` +
  `Pass projectWorkspaceMixin(lookup) on its \`uses\` (for harness-manager, \`harnessManager({ uses })\`).`;
