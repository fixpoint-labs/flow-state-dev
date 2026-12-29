/**
 * The base the host cuts each run from, asked when a run needs it rather than at start, so a checkout whose
 * `origin` can't be reached (offline, no access to the git host, a path this machine can't see) still opens.
 */
import { remoteDefaultBranch, type WorkspaceHost } from "@flow-state-dev/workspace";

/**
 * `host`, with each run cut from the working folder's pinned remote's default branch (`remoteDefaultBranch`), asked
 * when a run's source is, not at start. While the remote can't answer the source rejects, naming it, rather than cut
 * from `HEAD` (a preview branch, say); the next ask tries again, and the first answer is kept. `HEAD` only for a
 * folder that pins no remote.
 */
export function cutFromOriginDefault(host: WorkspaceHost, runsRoot: string, workdir: string): WorkspaceHost {
  let base: Promise<string | undefined> | undefined;
  return {
    ...host,
    source: async (ctx) => {
      const answer = await host.source(ctx);
      if (answer.kind !== "repo") return answer;
      base ??= remoteDefaultBranch(runsRoot, workdir).catch((error: unknown) => {
        base = undefined;
        throw error;
      });
      return { ...answer, baseRef: (await base) ?? "HEAD" };
    },
  };
}
