/**
 * `sourceReadMixin`: a worker reads the source its app's workspace host
 * runs on, with no coding run and no project.
 *
 * The same three reads as `projectSourceMixin` (`globSource`,
 * `readSource`, `grepSource`), over the host's own run source and read view,
 * in one preset, `read`, which a worker picks in its own file
 * (`mixins: { sourceRead: [read] }`). It names no project to the model
 * and installs no project resources: an app with no projects gives its host a
 * fixed source (one checkout), and a worker reads that. A refusal from the
 * source or the host is a tool result, never a thrown error. No tool writes.
 */
import { defineMixin } from "@flow-state-dev/core";
import type { WorkspaceHost } from "@flow-state-dev/workspace";
import { sourceReadTools } from "@flow-state-dev/projects";
import { readProjectSourceFor } from "@flow-state-dev/projects/internal";

/** The mixin's name, as a worker's file names it under `mixins:`. */
const SOURCE_READ_MIXIN = "sourceRead";

/** Options for {@link sourceReadMixin}. */
export interface SourceReadMixinOptions {
  /** The workspace host whose run source the reads read. It must have a read view (`readSource`). */
  workspace: WorkspaceHost;
}

/**
 * The mixin a worker flow installs so its workers can read the host's
 * source. Its one preset, `read`, is off until a worker's own file names it.
 *
 * @throws When the host has no read view (`readSource`).
 * @example
 *   const workspace = localRepoWorkspaceHost({ root, repo });
 *   workforce({ agent: { model, uses: [sourceReadMixin({ workspace })] } });
 */
export function sourceReadMixin(options: SourceReadMixinOptions) {
  const { workspace } = options;
  if (typeof workspace.readSource !== "function") {
    throw new Error(
      "sourceReadMixin: the workspace host has no read view (`readSource`), so its workers would have no way to " +
        "read its source. Pass a host that has one, such as `localWorkspaceHost`.",
    );
  }
  const tools = sourceReadTools((ctx, request) => readProjectSourceFor(workspace, ctx, request), {
    names: { glob: "globSource", read: "readSource", grep: "grepSource" },
    what: "the source you work on",
    root: "its root",
    uses: [],
  });
  return defineMixin({
    name: SOURCE_READ_MIXIN,
    presets: { read: { tools: [tools.glob, tools.read, tools.grep] }, default: [] },
  });
}
