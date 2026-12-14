// The app contract `start` and `fsdev dev --app` read: where the built pages are. The goal's run
// builds them into a folder of its own and names it in GOAL_APP_DIST, so nothing is written here.
import { fileURLToPath } from "node:url";

export function getAssetPath() {
  return process.env.GOAL_APP_DIST ?? fileURLToPath(new URL("./dist", import.meta.url));
}
