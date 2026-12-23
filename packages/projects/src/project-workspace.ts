// BP-031.
/**
 * `projectWorkspace()`: where a coding run on a project gets its files.
 *
 * A run source (`@flow-state-dev/workspace`) answers one question for a
 * workspace host: does this run cut a branch of a repository, or work on a set
 * of kept files? For a run on a project, this is where the answer comes from.
 * Which project the run works on is the host's lookup's to say
 * (`RunProjectLookup`, `run-project.ts`); the project's entry then says the
 * rest. A private project's entry and files are read in the owner's own user
 * scope, a shared project's in the organization's.
 *
 * Every step reads stored, server-written data, and the run's owner is the
 * request's resolved user, the same identity harness-manager records as the
 * run's owner, checked against the project's members.
 *
 * Refusals, each naming what it refused on, before any file or clone exists:
 * the lookup's own (Workforce's names no project, or one other than the
 * conversation's), and
 *
 * - `no-project`: no project at the address the lookup gave.
 * - `not-a-member`: the run's owner is
 *   not one of the project's members (for a private project, its owner).
 *
 * The kept files are the project's slice of `project-files/**` at its
 * visibility: the answer names the project's id as the key prefix, so a host
 * hydrates and saves `project-files/<projectId>/…` and nothing else.
 *
 * **A checkout on this machine, for the projects the operator names.** With
 * `checkouts`, a shared project an entry names, by its organization and id
 * (and tenant, exactly), whose row's `repository` is the entry's `remote`,
 * is answered with the entry's `checkout` path instead of the remote, for a
 * host that lists that path in `localRepositories`. The organization and
 * tenant are the run's session's, from its verified principal
 * (`principalFromContext`), never anything on the task. A private project, a
 * project in another organization or tenant, and a session with no
 * organization are never mapped: they get the answer they would without
 * `checkouts`. The row still names its remote; the path is the operator's.
 * An entry's `live` names the one user whose runs work in the checkout
 * itself instead of a worktree of it, matched on the run's own user.
 *
 * The collections are reached through `projectWorkspaceMixin(lookup)`,
 * which the block that asks the source must hold: pass it on the manager's
 * `uses`.
 */

import { isAbsolute } from "node:path";
import type { BlockContext } from "@flow-state-dev/core";
import {
  collectionIdFor,
  principalFromContext,
  type ProjectedEntryState,
  type RunSource,
  type RunSourceAnswer,
  type ScopePrincipal
} from "@flow-state-dev/workspace";
import {
  defineProjectFilesCollection,
  definePrivateProjectFilesCollection,
  type ProjectResourceState,
  type ProjectVisibility
} from "./collections";
import { projectFilesAccessor } from "./project-address";
import { repositoryProblem } from "./repository-value";
import { collectionAt } from "@flow-state-dev/core/helpers";
import { notHeld, runProjectOf, type RunProjectLookup } from "./run-project";

/**
 * A checkout on the server's machine that some shared projects' runs work in,
 * instead of a clone of their remote. The operator's config, never a row.
 */
export interface ProjectCheckout {
  /** The remote, exactly as the projects' rows store it in `repository`. */
  remote: string;
  /** The checkout's absolute path. List it in the host's `localRepositories` too. */
  checkout: string;
  /**
   * The shared projects whose runs work here, each by its organization and
   * id. `tenantId` is matched exactly: an entry that names one matches only a
   * run in that tenant, and one that names none only a run with none.
   */
  projects: readonly { orgId: string; id: string; tenantId?: string }[];
  /** The branch a run's branch is cut from. Omitted: whatever the checkout has checked out (`HEAD`). */
  baseRef?: string;
  /**
   * Let one user's runs work in the checkout itself, not a worktree of it
   * (`RepoRunSource.live`), so an app served from it reloads their edits. The
   * user is matched on the run's verified identity, never on the task; every
   * other member's runs still get a worktree. Omitted: every run gets one.
   */
  live?: { userId: string };
}

/** Options for {@link projectWorkspace}. */
export interface ProjectWorkspaceOptions {
  /** Checkouts on this machine, and the shared projects whose runs work in each. */
  checkouts?: readonly ProjectCheckout[];
}

/**
 * The run source for coding runs on a project.
 *
 * Answers `{ kind: "repo", repo, projectId, files }` for a project with a
 * repository, `{ kind: "files", projectId, files }` for one with none, or a
 * refusal (`ProjectWorkspaceRefusalReason`, or the lookup's). A shared project named in
 * `checkouts`, in the run's own organization and tenant and on the entry's
 * remote, is answered with the entry's `checkout` as its `repo` and the
 * entry's `baseRef`.
 *
 * @param lookup Which project a run works on, as the host says (Workforce's `runProjectLookup`).
 * @param options `checkouts`: see {@link ProjectCheckout}.
 * @returns A `RunSource` to hand `localWorkspaceHost({ source })`.
 * @throws When called, for a checkout that isn't an absolute path, a remote
 *   a project's entry couldn't store, or a project (organization, tenant and
 *   id) named twice, naming the entry. When asked, if the block asking does
 *   not hold `projectWorkspaceMixin(lookup)`.
 * @example
 *   harnessManager({
 *     workspace: localWorkspaceHost({ root, remotes: { allow: ["github.com"] }, source: projectWorkspace(runProjectLookup) }),
 *     uses: [projectWorkspaceMixin(runProjectLookup)],
 *     // ...
 *   });
 */
export function projectWorkspace(lookup: RunProjectLookup, options: ProjectWorkspaceOptions = {}): RunSource {
  const checkouts = checkedCheckouts(options.checkouts ?? []);
  const source: RunSource = async (ctx): Promise<RunSourceAnswer> => {
    const found = await runProjectOf(ctx, lookup);
    if (found.kind === "refused") return found;
    return answerFor(ctx, found.visibility, found.project, checkouts);
  };
  return source;
}

/**
 * The answer for `project` at `visibility`: its repository, or its files, with
 * its kept files beside either. A shared project a checkout entry maps, in
 * the run's own organization and tenant, gets the checkout instead of its
 * remote.
 */
function answerFor(
  ctx: BlockContext,
  visibility: ProjectVisibility,
  project: ProjectResourceState,
  checkouts: readonly ProjectCheckout[]
): RunSourceAnswer {
  const declaration = visibility === "private" ? definePrivateProjectFilesCollection() : defineProjectFilesCollection();
  const principal = principalFromContext(ctx);
  const kept = {
    collection: collectionAt<ProjectedEntryState>(ctx, projectFilesAccessor(visibility), notHeld),
    collectionId: collectionIdFor(declaration, principal)
  };
  if (project.repository == null) return { kind: "files", projectId: project.id, files: kept };
  const mapped = checkoutFor(checkouts, visibility, project, principal);
  if (mapped !== undefined) {
    // The run's own user, server-set: the identity the membership check read.
    const live = mapped.live !== undefined && ctx.user?.identity?.userId === mapped.live.userId;
    return {
      kind: "repo",
      repo: mapped.checkout,
      ...(mapped.baseRef !== undefined ? { baseRef: mapped.baseRef } : {}),
      projectId: project.id,
      files: kept,
      ...(live ? { live: true } : {})
    };
  }
  return { kind: "repo", repo: project.repository, projectId: project.id, files: kept };
}

// BP-031.
/**
 * The checkout entry that maps `project`, or `undefined`. Only a shared row,
 * only in a run whose session names an organization, matched on the stored
 * row's id and repository and the session's organization and tenant.
 * Exported for its tests.
 */
export function checkoutFor(
  checkouts: readonly ProjectCheckout[],
  visibility: ProjectVisibility,
  project: Pick<ProjectResourceState, "id" | "repository">,
  principal: Pick<ScopePrincipal, "orgId" | "tenantId">
): ProjectCheckout | undefined {
  const { orgId, tenantId } = principal;
  if (visibility !== "shared" || orgId === undefined) return undefined;
  return checkouts.find(
    (entry) =>
      entry.remote === project.repository &&
      entry.projects.some((named) => named.id === project.id && named.orgId === orgId && named.tenantId === tenantId)
  );
}

// BR-6.
/** `checkouts`, checked once when the source is built. Each refusal names the entry. */
function checkedCheckouts(checkouts: readonly ProjectCheckout[]): readonly ProjectCheckout[] {
  const seen = new Set<string>();
  checkouts.forEach((entry, index) => {
    const at = `projectWorkspace: checkouts[${index}]`;
    if (!isAbsolute(entry.checkout)) {
      throw new Error(`${at}: the checkout ${JSON.stringify(entry.checkout)} must be an absolute path.`);
    }
    const problem = repositoryProblem(entry.remote);
    if (problem !== undefined) throw new Error(`${at}: its remote can't be a project's repository: ${problem}.`);
    for (const named of entry.projects) {
      const key = JSON.stringify([named.orgId, named.tenantId ?? null, named.id]);
      if (seen.has(key)) {
        throw new Error(
          `${at}: project "${named.id}" of organization "${named.orgId}"` +
            `${named.tenantId !== undefined ? ` in tenant "${named.tenantId}"` : ""} is already named. ` +
            `A project's runs work in one checkout.`
        );
      }
      seen.add(key);
    }
  });
  return checkouts;
}
