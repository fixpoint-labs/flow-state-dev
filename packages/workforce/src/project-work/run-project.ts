// BP-031.
/**
 * Which project a coding run works on, as Workforce knows it: the
 * `RunProjectLookup` it fills for `@flow-state-dev/projects`
 * ({@link runProjectLookup}), which every run tool there (`projectWorkspace`,
 * `projectMcpTools`, `projectMcpMixin`, `projectChecks`, the source-read
 * tools) is handed. Projects then reads the project and checks the run's
 * owner against its members.
 *
 * It finds the project in this order, first match wins:
 *
 * 1. the session's own project: the one its user set (`workProjectId`), or
 *    the one its task was filed from (`filingProjectId`);
 * 2. the held task's: the project its row was stamped with when it was filed
 *    (a delegate's ongoing session has none of its own), else the one it
 *    names in `input.project`, by visibility and id. The task names a
 *    project; it never grants one. A task naming a project other than its
 *    conversation's is refused, never followed.
 *
 * Every step reads stored, server-written data: the session's server-written
 * fields, the held row's filing stamp, and the row the claim gate verified
 * for this run.
 */

import { defineMixin, type BlockContext } from "@flow-state-dev/core";
import type { RunSourceRefusal } from "@flow-state-dev/workspace";
import { filingProjectAddressOf, filingProjectOf } from "../conversation-board/filing-session";
import { filedProjectOf, claimedTask } from "../conversation-board/held-task";
import { conversationLedgerResources } from "../conversation-board/ledger";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import { projectAddressSchema, parseProjectRef, type ProjectAddress, type RunProjectLookup } from "@flow-state-dev/projects";

/**
 * Why the lookup refused. The refusal's `message` names the project.
 *
 * - `no-project`: neither finds a project, or the task names one by anything
 *   but its visibility and id.
 * - `other-project`: the task names a project other than its conversation's.
 */
type RunProjectLookupRefusalReason = "no-project" | "other-project";

// FIX-2333.
/**
 * What a filer does about a task with no project to work in. One wording for
 * both checks: the board's `no_project` at filing, for a flow that needs a
 * project, and this module's `no-project` at the run's start, its
 * backstop. Never "name one in `input.project`": a filer may be told never to.
 */
export const SET_THE_FILERS_PROJECT =
  "Set the project of the conversation that files it: call listProjects, then setWorkProject with the one to work in " +
  "(ask the user which when there are several, or create one when there is none), then file the task again.";

/**
 * Whether a task's input names a project (`input.project`), well formed or
 * not. The filing check lets such a task through, and the run checks the
 * name's shape and the project ({@link runProjectLookup}).
 */
export function namesProject(input: unknown): boolean {
  return input != null && typeof input === "object" && (input as { project?: unknown }).project != null;
}

/**
 * The project a run works on: its conversation's, else its held task's.
 * Hand it to every run tool `@flow-state-dev/projects` offers, and put
 * `projectWorkspaceMixin(runProjectLookup)` on the `uses` of the block that
 * asks one: it installs the conversation ledger the held task is read from.
 *
 * @example
 *   const source = projectWorkspace(runProjectLookup);
 *   harnessManager({ workspace: localWorkspaceHost({ root, remotes, source }), uses: [projectWorkspaceMixin(runProjectLookup)] });
 */
export const runProjectLookup: RunProjectLookup = {
  projectOf,
  uses: [defineMixin({ name: "run-project-lookup", resources: conversationLedgerResources })]
};

/** The address of the project a run works on, or a refusal. */
async function projectOf(ctx: BlockContext): Promise<ProjectAddress | RunSourceRefusal> {
  const held = (await claimedTask(ctx))?.row;
  const named = namedProjectOf(held);
  if (named.kind === "malformed") return named.refusal;
  // The session's project address is the one the board writes on a task it
  // files (`filingProjectAddressOf`), so the two can't disagree.
  const state = ctx.session?.state;
  const own = filingProjectAddressOf(state);
  const filedIn = filingProjectOf(state);
  if (filedIn !== undefined) {
    if (own === undefined) return refused("no-project", `this run's session names project "${filedIn}", which names no project.`);
    return otherProject(named, own) ?? own;
  }
  // The project the held task was filed in (FIX-2161), kept on its row.
  // The board's filing check (FIX-2333, FIX-2894: `inputLookup`'s `hasProject`) asks the same
  // order before a row exists: a change here belongs there too.
  const stamped = filedProjectOf(held);
  if (stamped !== undefined) {
    const address = parseProjectRef(stamped);
    if (address === undefined) return refused("no-project", `the task was filed in project "${stamped}", which names no project.`);
    return otherProject(named, address) ?? address;
  }
  if (named.kind === "named") return named.address;
  return refused(
    "no-project",
    `this run's session works in no project, and its task names none, so its coding runs have nowhere to keep their files. ${SET_THE_FILERS_PROJECT}`
  );
}

/** What the task this run holds says about its project. */
type NamedProject =
  | { readonly kind: "none" }
  | { readonly kind: "named"; readonly address: ProjectAddress }
  | { readonly kind: "malformed"; readonly refusal: RunSourceRefusal };

/**
 * The project the task this run holds names in `input.project`, by visibility
 * and id. The row is the one the gate verified for this run, on the
 * conversation's board the task session was opened for: the row whose run
 * link names this request (`claimedTask`). Never the dispatch's payload. A run
 * outside a conversation's task session names none.
 */
function namedProjectOf(held: Task | undefined): NamedProject {
  if (!namesProject(held?.input)) return { kind: "none" };
  const input = held!.input as { project: unknown };
  const parsed = projectAddressSchema.safeParse(input.project);
  if (parsed.success) return { kind: "named", address: parsed.data };
  return {
    kind: "malformed",
    refusal: refused(
      "no-project",
      `the task names project ${JSON.stringify(input.project)}, and a project is named by its visibility and id: ` +
        '`{ "visibility": "shared" | "private", "id": "<project>" }`.'
    )
  };
}

/**
 * The refusal for a task naming a project other than its conversation's, or
 * `undefined` when it names none, or the same one. A conversation's project
 * is never overridden.
 */
function otherProject(named: NamedProject, own: ProjectAddress | undefined): RunSourceRefusal | undefined {
  if (named.kind !== "named" || own === undefined) return undefined;
  const { address } = named;
  if (address.visibility === own.visibility && address.id === own.id) return undefined;
  return refused(
    "other-project",
    `the task names ${address.visibility} project "${address.id}", but the conversation that filed it belongs to ` +
      `${own.visibility} project "${own.id}". A task works in its conversation's project.`
  );
}

/** A refusal answer. */
function refused(reason: RunProjectLookupRefusalReason, message: string): RunSourceRefusal {
  return { kind: "refused", reason, message };
}
