/**
 * The project writes: `createProject`, `setRepository`, `setMcpServers`, `setChecks`, `setScreenshots` and `setBrief`.
 *
 * **Shared or private.** `createProject` takes a `visibility`, `"shared"` when
 * omitted. A shared project is a row of the organization's `projects`; a
 * private one is the same row in its owner's user scope, with only its owner
 * as a member. Every later read
 * and write names the project by its address, its visibility plus its id
 * (`project-address.ts`).
 *
 * Each is a block an app installs on the flow that creates projects — its own
 * boot code, or the Shift Coordinator's tool — and {@link defineProjectBlocks}
 * also hands them back, with the project files read (`project-files.ts`), as
 * an `actions` map to spread into a flow.
 *
 * **Who the owner is.** The creating session's owner, as the engine recorded
 * it, never a field of the input. `members` in the input is the creator's own
 * grant, and the owner is always one of them. Nothing else writes `members`:
 * `join` never adds its caller.
 *
 * **Re-sending a create.** The same owner sending the same id again gets the
 * existing row back, unchanged.
 *
 * **MCP servers.** A project names the MCP servers its coding runs get, by the
 * bare names the host offers: `defineProjectBlocks({ mcpServers })` is that
 * list, and with none every name is refused (`mcp-server-name.ts`). The row
 * holds names only; the address is the host's and the key each user's own.
 *
 * **Checks.** A project names the commands that check its code (`checks`),
 * each one program and its arguments; a line a shell would read as more than
 * one is refused `invalid-check`. Nothing runs them until a host opts in with
 * `projectChecks()`.
 *
 * **Screenshots.** A project names the commands that photograph its screens
 * (`screenshots`), each with the paths whose change runs it; a command is
 * checked as a check is, and one with no path is refused
 * `invalid-screenshot`. Nothing runs them until a host opts in with
 * `projectScreenshots()`.
 */

import { defineView, handler, type ViewDefinition } from "@flow-state-dev/core";
import type { ActionConfig, BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";
import { retryOnConflict } from "./cas-retry";
import { CHECK_REPOSITORY_VIEW, PROJECT_SETUP_VIEW } from "./project-keys";
import {
  PRIVATE_PROJECTS_RESOURCE,
  PROJECTS_RESOURCE,
  projectAddressSchema,
  projectIdProblem,
  projectResourceStateSchema,
  projectVisibilitySchema,
  type ProjectAddress,
  type ProjectVisibility
} from "./collections";
import { projectAt, PROJECT_ENTRY_RESOURCES } from "./project-address";
import { isMember } from "./membership-gate";
import { isAlreadyExists } from "./store-errors";
import { readProjectFiles } from "./project-files";
import { listProjects, readProject } from "./project-read";
import { defineProjectSetupView, projectOfWrite, type ProjectSetupView } from "./project-coordinator";
import { ProjectRefusedError } from "./project-refusal";
import { repositoryProblem } from "./repository-value";
import { checkedMcpServers } from "./mcp-server-name";
import { connectorKeysAdapter } from "./mcp-credentials";
import type { InboundTransportAdapter } from "@flow-state-dev/engine/host";
import { checkoutCommandProblem } from "@flow-state-dev/workspace";

/** What creating a project takes. Closed: nothing in it names the owner. */
/** One screenshot command a project names: the command, and the paths (globs from the repository's root) whose change runs it. */
const screenshotCommandSchema = z.object({ command: z.string(), paths: z.array(z.string()) }).strict();

export const createProjectInputSchema = z
  .object({
    /** The project's id: one path segment, never `unassigned`. */
    id: z.string().min(1),
    title: z.string().min(1),
    brief: z.string().optional(),
    /**
     * `"shared"` (the default): a row of the organization, which everyone in it
     * reads. `"private"`: the same row in the creator's user scope, which nobody
     * else lists or reads.
     */
    visibility: projectVisibilitySchema.optional(),
    /**
     * On a shared project, who besides the creator may open workstreams in it.
     * The creator is always a member. A private project names nobody else.
     */
    members: z.array(z.string().min(1)).optional(),
    /** The git remote the project's code lives in. Omitted or `null`: a project with no repository. */
    repository: z.string().nullable().optional(),
    /**
     * The MCP servers the project's coding runs get, by the names the host
     * offers. Omitted: none. Checked like `setMcpServers`.
     */
    mcpServers: z.array(z.unknown()).optional(),
    /** The commands that check the project's code. Omitted: none. Checked like `setChecks`. */
    checks: z.array(z.string()).optional(),
    /** The commands that photograph the project's screens. Omitted: none. Checked like `setScreenshots`. */
    screenshots: z.array(screenshotCommandSchema).optional()
  })
  .strict();

/** @see createProjectInputSchema */
export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;

/** What creating a project returns: the row, where it lives, and whether this call wrote it. */
export const createProjectOutputSchema = z.object({
  project: projectResourceStateSchema,
  /** Where the row lives. With the row's id, the project's address. */
  visibility: projectVisibilitySchema,
  /** `false` when the same owner re-sent an id it already holds; the row is returned unchanged. */
  created: z.boolean()
});

/** @see createProjectOutputSchema */
export type CreateProjectOutput = z.infer<typeof createProjectOutputSchema>;

/** What `setRepository` takes: the address and the new remote or `null`. No address: the linked project. */
export const setRepositoryInputSchema = z
  .object({ project: projectAddressSchema.optional(), repository: z.string().nullable() })
  .strict();

/** @see setRepositoryInputSchema */
export type SetRepositoryInput = z.infer<typeof setRepositoryInputSchema>;

/** What setting a project's repository returns: the row as written. */
export const setRepositoryOutputSchema = z.object({ project: projectResourceStateSchema });

/**
 * What `setMcpServers` takes: the address and the whole new list of MCP
 * server names; `[]` turns them all off. No address: the linked project.
 * Each item is checked by the write, not here, so a value that isn't a name
 * is refused as `invalid-mcp-server` without being repeated.
 */
export const setMcpServersInputSchema = z
  .object({ project: projectAddressSchema.optional(), mcpServers: z.array(z.unknown()) })
  .strict();

/** @see setMcpServersInputSchema */
export type SetMcpServersInput = z.infer<typeof setMcpServersInputSchema>;

/** What setting a project's MCP servers returns: the row as written. */
export const setMcpServersOutputSchema = z.object({ project: projectResourceStateSchema });

/**
 * What `setScreenshots` takes: the address and the whole new list of
 * screenshot commands, each with the paths whose change runs it; `[]` names
 * none. No address: the linked project.
 */
export const setScreenshotsInputSchema = z
  .object({ project: projectAddressSchema.optional(), screenshots: z.array(screenshotCommandSchema) })
  .strict();

/** @see setScreenshotsInputSchema */
export type SetScreenshotsInput = z.infer<typeof setScreenshotsInputSchema>;

/** What setting a project's screenshot commands returns: the project as written. */
export const setScreenshotsOutputSchema = z.object({ project: projectResourceStateSchema });

/** What `setChecks` takes: the address and the whole new list of commands; `[]` names none. No address: the linked project. */
export const setChecksInputSchema = z
  .object({ project: projectAddressSchema.optional(), checks: z.array(z.string()) })
  .strict();

/** @see setChecksInputSchema */
export type SetChecksInput = z.infer<typeof setChecksInputSchema>;

/** What setting a project's checks returns: the row as written. */
export const setChecksOutputSchema = z.object({ project: projectResourceStateSchema });

/** Options for {@link defineProjectBlocks}. */
export interface ProjectBlocksOptions {
  /**
   * The names of the MCP servers this host offers its projects. A project
   * may name only these. Absent or empty: it offers none, and every name is
   * refused `unknown-mcp-server`.
   */
  mcpServers?: readonly string[];
  /**
   * Whether a run on a repository would get a checkout on this machine (a
   * workspace host's `checkRepository`). Given: `createProject` and
   * `setRepository` refuse an unusable one `repository-unusable` with the
   * host's words, and a `checkRepository` view asks first, with no session.
   * Absent: no refusal and no view.
   */
  checkRepository?: RepositoryCheck;
  // FIX-2775 D3.
  /**
   * The worker each user's project coordinator runs as (an installation's
   * `projectCoordinator()?.worker ?? null`), asked on each read of the
   * `projectSetup` view. Absent: the view answers `null`.
   */
  projectCoordinator?: () => string | null;
}

/** The host's answer for one repository: where a run's checkout would be, or why there would be none. */
export const repositoryCheckAnswerSchema = z.union([
  z.object({ usable: z.literal(true), how: z.enum(["worktree", "clone"]) }),
  z.object({ usable: z.literal(false), problem: z.string() })
]);

/** @see repositoryCheckAnswerSchema */
export type RepositoryCheckAnswer = z.infer<typeof repositoryCheckAnswerSchema>;

/** Asks the host whether a run on `repository` would get a checkout. See `ProjectBlocksOptions.checkRepository`. */
export type RepositoryCheck = (repository: string) => Promise<RepositoryCheckAnswer>;

/** What `setBrief` takes: the address and the new brief or `null`. No address: the linked project. */
export const setBriefInputSchema = z
  .object({ project: projectAddressSchema.optional(), brief: z.string().nullable() })
  .strict();

/** @see setBriefInputSchema */
export type SetBriefInput = z.infer<typeof setBriefInputSchema>;

/** What setting a project's brief returns: the row as written. */
export const setBriefOutputSchema = z.object({ project: projectResourceStateSchema });

/** The repository check as a view, as {@link defineProjectBlocks} builds it from the host's check. */
export type CheckRepositoryView = ViewDefinition<
  BlockDefinition<typeof checkRepositoryInputSchema, typeof repositoryCheckAnswerSchema>,
  "user"
>;

/**
 * The project writes, the project read and the project files read, the same
 * blocks as an `actions` map, the repository check and the project setup as a
 * `views` map, and the connector keys route as a transport adapter.
 */
export type ProjectBlocks = {
  createProject: ReturnType<typeof defineWriteProject>;
  setRepository: ReturnType<typeof defineSetRepository>;
  setMcpServers: ReturnType<typeof defineSetMcpServers>;
  setChecks: typeof setChecks;
  setScreenshots: typeof setScreenshots;
  setBrief: typeof setBrief;
  readProject: typeof readProject;
  listProjects: typeof listProjects;
  readProjectFiles: typeof readProjectFiles;
  actions: {
    createProject: ActionConfig;
    setRepository: ActionConfig;
    setMcpServers: ActionConfig;
    setChecks: ActionConfig;
    setScreenshots: ActionConfig;
    setBrief: ActionConfig;
    readProject: ActionConfig;
    listProjects: ActionConfig;
    readProjectFiles: ActionConfig;
  };
  // FIX-2624.
  views: {
    /** Present only when the host gave `checkRepository`. */
    checkRepository?: CheckRepositoryView;
    // FIX-2775 D3.
    /** Always: the host's project coordinator, `null` when it gave none. */
    projectSetup: ProjectSetupView;
  };
  // FIX-2775 D3.
  /**
   * The connector keys route, for `createFlowState({ adapters })`: each user's
   * own key for a server in `mcpServers`, read, set and cleared at
   * `CONNECTOR_KEYS_PATH`, the caller verified by the projects flow's sign-in.
   * Serves no route when the host offers none.
   */
  connectorKeys: InboundTransportAdapter;
};

const unique = (ids: readonly string[]): string[] => [...new Set(ids)];

/** Refuse a repository value no row may record. `null` and omitted are a project with none. */
function assertRepository(repository: string | null | undefined): void {
  if (repository == null) return;
  const problem = repositoryProblem(repository);
  if (problem !== undefined) throw new ProjectRefusedError("invalid-repository", `${problem}.`);
}

/**
 * Refuse a repository the host says no run could check out. Asked after the
 * value itself passed. A check that throws (git timed out, say) fails the
 * write with its own error: it is neither a refusal nor a pass.
 */
async function assertRepositoryUsable(check: RepositoryCheck | undefined, repository: string | null | undefined): Promise<void> {
  if (check === undefined || repository == null) return;
  const answer = await check(repository);
  if (!answer.usable) throw new ProjectRefusedError("repository-unusable", answer.problem);
}

/** The commands, trimmed, or refused `invalid-check` naming the first a row may not record. */
function checkedChecks(checks: readonly string[]): string[] {
  const trimmed = checks.map((check) => check.trim());
  for (const check of trimmed) {
    const problem = checkoutCommandProblem(check);
    if (problem !== undefined) throw new ProjectRefusedError("invalid-check", `${problem}.`);
  }
  return trimmed;
}

/** The screenshot commands, trimmed, or refused `invalid-screenshot` naming the first a project may not record. */
function checkedScreenshots(screenshots: ReadonlyArray<{ command: string; paths: readonly string[] }>): Array<{ command: string; paths: string[] }> {
  return screenshots.map(({ command, paths }) => {
    const trimmed = command.trim();
    const problem = checkoutCommandProblem(trimmed);
    if (problem !== undefined) throw new ProjectRefusedError("invalid-screenshot", `${problem}.`);
    const globs = paths.map((path) => path.trim()).filter((path) => path !== "");
    if (globs.length === 0) throw new ProjectRefusedError("invalid-screenshot", `"${trimmed}" names no paths, so no change would ever run it.`);
    return { command: trimmed, paths: globs };
  });
}

/** `createProject`, refusing an MCP server name outside `offered`. */
function defineWriteProject(offered: readonly string[], check: RepositoryCheck | undefined) {
  return handler({
    name: "project-create",
    inputSchema: createProjectInputSchema,
    outputSchema: createProjectOutputSchema,
    resources: PROJECT_ENTRY_RESOURCES,
    execute: async (input, ctx): Promise<CreateProjectOutput> => {
      const problem = projectIdProblem(input.id);
      if (problem !== undefined) throw new ProjectRefusedError("invalid-project-id", `${problem}.`);
      assertRepository(input.repository);
      const mcpServers = checkedMcpServers(input.mcpServers ?? [], offered);
      const checks = checkedChecks(input.checks ?? []);
      const screenshots = checkedScreenshots(input.screenshots ?? []);
      const owner = ctx.session.identity.userId;
      if (owner === undefined || owner.length === 0) {
        throw new Error("createProject needs a session with an owner: the owner is the session's user.");
      }
      const visibility: ProjectVisibility = input.visibility ?? "shared";
      const members = unique([owner, ...(input.members ?? [])]);
      if (visibility === "private") {
        const others = members.filter((member) => member !== owner);
        if (others.length > 0) {
          throw new ProjectRefusedError(
            "private-has-members",
            `a private project is its owner's alone, so it can't list ${others.map((m) => `"${m}"`).join(", ")}. ` +
              `Make it shared to work on it with others.`
          );
        }
      }
      const projects = ctx.resources[visibility === "private" ? PRIVATE_PROJECTS_RESOURCE : PROJECTS_RESOURCE];

      const existingProject = (state: Readonly<Record<string, unknown>>): CreateProjectOutput => {
        if (visibility === "shared" && state.ownerUserId !== owner) {
          throw new ProjectRefusedError(
            "project-id-held",
            `project id "${input.id}" is held by another owner. Choose another id.`
          );
        }
        return { project: projectResourceStateSchema.parse(state), visibility, created: false };
      };

      const existing = await projects.getOptional(input.id);
      if (existing !== undefined) return existingProject(existing.state);
      // Only a create that makes a project asks the host about the repository.
      await assertRepositoryUsable(check, input.repository);

      const project = projectResourceStateSchema.parse({
        id: input.id,
        title: input.title,
        brief: input.brief,
        ownerUserId: owner,
        members,
        repository: input.repository,
        mcpServers,
        checks,
        screenshots
      });
      try {
        await projects.create(input.id, project);
      } catch (error) {
        const winner = isAlreadyExists(error) ? await projects.getOptional(input.id) : undefined;
        if (winner === undefined) throw error;
        return existingProject(winner.state);
      }
      return { project, visibility, created: true };
    }
  });
}

/**
 * `setRepository`: set, change or clear a project's repository. Members only.
 * The row is rewritten from the state the store hands the updater, so a
 * concurrent write keeps what it wrote, and of two
 * `setRepository` writes at once the later one wins whole. A lost race is
 * retried past the engine's own budget, as the other contended row writes are.
 */
function defineSetRepository(check: RepositoryCheck | undefined) {
  return handler({
    name: "project-set-repository",
    inputSchema: setRepositoryInputSchema,
    outputSchema: setRepositoryOutputSchema,
    resources: PROJECT_ENTRY_RESOURCES,
    execute: async (input, ctx) => {
      const row = await projectRowToChange(ctx, input.project, "repository");
      assertRepository(input.repository);
      await assertRepositoryUsable(check, input.repository);
      await retryOnConflict(() => row.updateState((state) => ({ ...state, repository: input.repository })));
      return { project: projectResourceStateSchema.parse(row.state) };
    }
  });
}

const checkRepositoryInputSchema = z.object({ repository: z.string() }).strict();

// FIX-2624.
/**
 * `checkRepository`: the same question `createProject` and `setRepository`
 * ask, as a view a page reads before either, with no session, so its answer
 * and the write's refusal are one answer. A value no row may record answers
 * its problem too.
 */
function defineCheckRepositoryView(check: RepositoryCheck): CheckRepositoryView {
  return defineView({
    scope: "user",
    description:
      "Whether a coding run on this repository would get a checkout on this machine, and why not. The same check createProject and setRepository refuse with.",
    block: handler({
      name: "project-check-repository",
      inputSchema: checkRepositoryInputSchema,
      outputSchema: repositoryCheckAnswerSchema,
      execute: async (input): Promise<RepositoryCheckAnswer> => {
        const problem = repositoryProblem(input.repository);
        if (problem !== undefined) return { usable: false, problem: `${problem}.` };
        return await check(input.repository);
      }
    })
  }) as CheckRepositoryView;
}

/**
 * `setMcpServers`: replace a project's MCP server names whole; `[]` turns
 * them off. Members only, each name one `offered`. Rewritten like
 * `setRepository`, so a concurrent write to another field keeps what it wrote.
 */
function defineSetMcpServers(offered: readonly string[]) {
  return handler({
    name: "project-set-mcp-servers",
    inputSchema: setMcpServersInputSchema,
    outputSchema: setMcpServersOutputSchema,
    resources: PROJECT_ENTRY_RESOURCES,
    execute: async (input, ctx) => {
      const row = await projectRowToChange(ctx, input.project, "MCP servers");
      const mcpServers = checkedMcpServers(input.mcpServers, offered);
      await retryOnConflict(() => row.updateState((state) => ({ ...state, mcpServers })));
      return { project: projectResourceStateSchema.parse(row.state) };
    }
  });
}

/**
 * `setChecks`: replace a project's check commands whole; `[]` names none.
 * Members only. Rewritten like `setRepository`, so a concurrent write to
 * another field keeps what it wrote.
 */
const setChecks = handler({
  name: "project-set-checks",
  inputSchema: setChecksInputSchema,
  outputSchema: setChecksOutputSchema,
  resources: PROJECT_ENTRY_RESOURCES,
  execute: async (input, ctx) => {
    const row = await projectRowToChange(ctx, input.project, "checks");
    const checks = checkedChecks(input.checks);
    await retryOnConflict(() => row.updateState((state) => ({ ...state, checks })));
    return { project: projectResourceStateSchema.parse(row.state) };
  }
});

/**
 * `setScreenshots`: replace a project's screenshot commands whole; `[]` names
 * none. Members only. Rewritten like `setRepository`, so a concurrent write to
 * another field keeps what it wrote.
 */
const setScreenshots = handler({
  name: "project-set-screenshots",
  inputSchema: setScreenshotsInputSchema,
  outputSchema: setScreenshotsOutputSchema,
  resources: PROJECT_ENTRY_RESOURCES,
  execute: async (input, ctx) => {
    const project = await projectRowToChange(ctx, input.project, "screenshots");
    const screenshots = checkedScreenshots(input.screenshots);
    await retryOnConflict(() => project.updateState((state) => ({ ...state, screenshots })));
    return { project: projectResourceStateSchema.parse(project.state) };
  }
});

/** Members only. Rewritten like `setRepository`, so a concurrent write keeps what it wrote. */
const setBrief = handler({
  name: "project-set-brief",
  inputSchema: setBriefInputSchema,
  outputSchema: setBriefOutputSchema,
  resources: PROJECT_ENTRY_RESOURCES,
  execute: async (input, ctx) => {
    const row = await projectRowToChange(ctx, input.project, "brief");
    await retryOnConflict(() => row.updateState((state) => ({ ...state, brief: input.brief })));
    return { project: projectResourceStateSchema.parse(row.state) };
  }
});

/** The row a later write changes ({@link projectOfWrite}), when the caller is one of its members. */
async function projectRowToChange(ctx: BlockContext, named: ProjectAddress | undefined, field: string) {
  const address = projectOfWrite(ctx.session.state, named, `change its ${field}`);
  const row = await projectAt(ctx, address);
  if (!isMember(row.state, ctx.session.identity.userId)) {
    throw new ProjectRefusedError("not-a-member", `only project "${address.id}"'s members may change its ${field}.`);
  }
  return row;
}

/**
 * Build the project writes, the project read, the caller's project list and
 * the project files read. Register them on a flow at `PROJECTS_FLOW`:
 * the projects collections' `runBy` names that flow, so a client's project
 * write runs there. Mount `connectorKeys` among the host's adapters, so each
 * user can set their key for the servers a project names.
 *
 * @param options `mcpServers`: the MCP server names this host offers its
 *   projects, and the connectors the keys route takes keys for. Absent: none,
 *   a project can name no server, and the route serves nothing.
 *   `checkRepository`: the host's repository check (see
 *   `ProjectBlocksOptions.checkRepository`). `projectCoordinator`: what the
 *   `projectSetup` view answers.
 * @example
 *   const projects = defineProjectBlocks({ mcpServers: ["linear"] });
 *   defineFlow({ kind: PROJECTS_FLOW, actions: { ...projects.actions }, views: { ...projects.views } });
 *   createFlowState({ flows, adapters: [projects.connectorKeys] });
 */
export function defineProjectBlocks(options: ProjectBlocksOptions = {}): ProjectBlocks {
  const offered = [...(options.mcpServers ?? [])];
  const createProject = defineWriteProject(offered, options.checkRepository);
  const setRepository = defineSetRepository(options.checkRepository);
  const setMcpServers = defineSetMcpServers(offered);
  return {
    createProject,
    setRepository,
    setMcpServers,
    setChecks,
    setScreenshots,
    setBrief,
    readProject,
    listProjects,
    readProjectFiles,
    actions: {
      createProject: {
        block: createProject,
        description: "Create a project owned by the caller, with its members. Refused when the id is held by another owner."
      },
      setRepository: {
        block: setRepository,
        description:
          "Set, change or clear (null) the git remote a project's code lives in. Members only; a bare path or a remote carrying a credential is refused."
      },
      setMcpServers: {
        block: setMcpServers,
        description:
          "Replace the MCP servers a project's coding runs get, by the names the server offers; [] turns them off. Members only."
      },
      setChecks: {
        block: setChecks,
        description:
          "Replace the commands that check a project's code (for example \"pnpm typecheck\"), each one program and its arguments with no shell operators; [] names none. Members only."
      },
      setScreenshots: {
        block: setScreenshots,
        description:
          "Replace the commands that photograph a project's screens before and after a coding run, each with the paths whose change runs it (for example { command: \"pnpm --filter web screenshots\", paths: [\"web/src/**\"] }); [] names none. Members only."
      },
      setBrief: {
        block: setBrief,
        description: "Set, change or clear (null) a project's brief: what the project is for. Members only."
      },
      readProject: {
        block: readProject,
        description:
          "Read a project by its address: its resource, every workstream's entry, and its progress worked out from them."
      },
      listProjects: {
        block: listProjects,
        description:
          "List the projects the caller is a member of: each one's visibility, id, title and repository (null when it has none)."
      },
      readProjectFiles: {
        block: readProjectFiles,
        description: "Read the files a project keeps: each file's path under the project and its size in bytes. Members only."
      }
    },
    views: {
      ...(options.checkRepository === undefined ? {} : { [CHECK_REPOSITORY_VIEW]: defineCheckRepositoryView(options.checkRepository) }),
      [PROJECT_SETUP_VIEW]: defineProjectSetupView(options.projectCoordinator)
    },
    connectorKeys: connectorKeysAdapter(offered)
  };
}
