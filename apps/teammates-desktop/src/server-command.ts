/**
 * What runs the server: which Node, and which `teammates` command. The packaged app runs the Node
 * packaged with it (`resources/node`, pinned and checked when it is packaged) and the Teammates
 * installed beside it (`resources/teammates`), never the system's: a person with no Node has one,
 * and its native SQLite build matches it. A checkout runs its own command on the developer's Node.
 */
// FIX-3156 slice 3.
import { join } from "node:path";
import type { PlatformDecisions } from "./platform.ts";

/** The `teammates` command, as npm installs it under `root`. */
const commandIn = (root: string) => join(root, "node_modules", "@flow-state-dev", "teammates", "bin", "teammates.mjs");

/**
 * The server's Node and command. `packaged` and `resources` are Electron's (`app.isPackaged`,
 * `process.resourcesPath`); `control` is this build's goal control (`system-node` runs the first
 * `node` on `PATH`, to show the goal fails that); `env` is read only outside a package
 * (`TEAMMATES_DESKTOP_NODE`, or the first `node` on `PATH`).
 */
export function serverCommand(at: {
  readonly packaged: boolean;
  readonly resources: string;
  readonly appRoot: string;
  readonly control: string;
  readonly env: NodeJS.ProcessEnv;
  readonly decisions: PlatformDecisions;
}): { node: string; command: string } {
  if (!at.packaged) return { node: at.env.TEAMMATES_DESKTOP_NODE ?? "node", command: commandIn(at.appRoot) };
  return {
    node: at.control === "system-node" ? "node" : join(at.resources, "node", at.decisions.bundledNode),
    command: commandIn(join(at.resources, "teammates")),
  };
}
