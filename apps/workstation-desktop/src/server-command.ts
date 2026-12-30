/**
 * What runs the server: which Node, and which `flow-state` command. The packaged app runs the Node
 * packaged with it (`resources/node`, pinned and checked when it is packaged) and the Workstation
 * deployed beside it (`resources/workstation`, the package itself at its root), never the system's: a person with no Node has one,
 * and its native SQLite build matches it. A checkout runs its own command on the developer's Node.
 */
// FIX-3156 slice 3.
import { dirname, isAbsolute, join } from "node:path";
import type { PlatformDecisions } from "./platform.ts";

/** The `flow-state` command, as npm installs it under `root`. */
const commandIn = (root: string) => join(root, "node_modules", "@flow-state-dev", "workstation", "bin", "flow-state.mjs");

/**
 * The server's Node and command. `packaged` and `resources` are Electron's (`app.isPackaged`,
 * `process.resourcesPath`); `control` is this build's goal control (`system-node` runs the first
 * `node` on `PATH`, to show the goal fails that); `env` is read only outside a package
 * (`WORKSTATION_DESKTOP_NODE`, or the first `node` on `PATH`).
 */
export function serverCommand(at: {
  readonly packaged: boolean;
  readonly resources: string;
  readonly appRoot: string;
  readonly control: string;
  readonly env: NodeJS.ProcessEnv;
  readonly decisions: PlatformDecisions;
}): { node: string; command: string } {
  if (!at.packaged) return { node: at.env.WORKSTATION_DESKTOP_NODE ?? "node", command: commandIn(at.appRoot) };
  return {
    node: at.control === "system-node" ? "node" : join(at.resources, "node", at.decisions.bundledNode),
    command: join(at.resources, "workstation", "bin", "flow-state.mjs"),
  };
}

/**
 * The folders the server's `PATH` starts with: the packaged app's own Node's, so any `node` the
 * server or a child runs by name is that one, wherever the OS's tool folders (Homebrew's, on
 * macOS) hold another. None outside a package, or when `node` is itself the `PATH`'s (the goal's
 * system-node control).
 */
export function nodeFirstOnPath(run: { readonly node: string }, packaged: boolean): string[] {
  return packaged && isAbsolute(run.node) ? [dirname(run.node)] : [];
}
