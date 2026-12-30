/**
 * What the host builds differently while coding is off (`codingState`): the workspace host the
 * read tools read through, and the line every teammate's context carries. Coding off withholds:
 * no agent's package loaded and no worktree cut, so the host has no agents' pieces to hand here.
 */
import { defineMixin } from "@flow-state-dev/core";
import { localRepoWorkspaceHost, localWorkspaceHost, type LocalRepoWorkspaceHostOptions, type WorkspaceHost, type WorkspaceSetup } from "@flow-state-dev/workspace";
import { codingOffLine, type CodingState } from "./coding-state.ts";
import { cutFromOriginDefault } from "./origin-base.ts";

/**
 * The workspace host for `workdir`. Coding on: each run a worktree of it, with `setup` and the agents'
 * pieces (`agents`), or that folder's own checkout for a run of `live`'s user that asks for it. Off in a repository: the same repository, for the read tools alone. Off with no
 * repository: a host that cuts nothing, whose every read answers, as the read tools' refused result,
 * that this install has no working folder, why, and what to do.
 */
export function codingWorkspace(
  coding: CodingState,
  options: { runsRoot: string; workdir: string; setup?: WorkspaceSetup; agents?: Pick<LocalRepoWorkspaceHostOptions, "onRemoved" | "pullRequestsAs">; live?: LocalRepoWorkspaceHostOptions["live"] },
): WorkspaceHost {
  const { runsRoot, workdir } = options;
  if (!coding.on && coding.repository === null) {
    const message = `This install has no working folder: ${coding.reason}. ${coding.remedy}`;
    return localWorkspaceHost({ root: runsRoot, remotes: { allow: [] }, source: () => ({ kind: "refused", reason: "no-working-folder", message }) });
  }
  const running = coding.on ? { ...(options.setup === undefined ? {} : { setup: options.setup }), ...options.agents, ...(options.live === undefined ? {} : { live: options.live }) } : {};
  return cutFromOriginDefault(localRepoWorkspaceHost({ root: runsRoot, repo: workdir, ...running }), runsRoot, workdir);
}

/**
 * What every teammate's context says while coding is off: the start banner's line, so Chief of
 * Staff files no coding task and tells the user why and how to turn coding on.
 */
export function codingOffMixin(coding: Extract<CodingState, { on: false }>) {
  const said = `${codingOffLine(coding)} No coding task can be filed until then: when the user asks for a code change, say so, with that reason and what to do.`;
  return defineMixin({ name: "workstation:coding-off", presets: { context: { context: [() => ({ coding: said })] }, default: ["context"] } });
}
