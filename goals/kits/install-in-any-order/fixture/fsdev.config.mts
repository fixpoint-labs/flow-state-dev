/**
 * The fixture app: three kits listed against their `requires` order.
 *
 * The app names its own folder once, as a scope: `B_FOLDER` when set (read
 * against the working directory), otherwise this file's folder, so `b` reads
 * `b/greeting.txt` there. `GOAL_CASE` is read by `kits.mts`, and `unrequired`
 * also lists kit `e`.
 */
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { b, c, d, e } from "./kits.mts";

const folder = process.env.B_FOLDER ?? dirname(fileURLToPath(import.meta.url));

export default createFlowState({
  // Never in requires order: that would hide an install in list order.
  kits: [d(), b(), c(), ...(process.env.GOAL_CASE === "unrequired" ? [e()] : [])],
  // The app's own folder, trusted in its own code.
  folders: { scopes: [{ path: folder, scope: "folder" }], trusted: (root) => root === folder },
  root: import.meta.url,
  stores: { default: { primary: inMemoryStores() } },
});
