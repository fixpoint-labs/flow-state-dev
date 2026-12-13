// The app contract `start` reads: where the built pages are.
import { fileURLToPath } from "node:url";

export function getAssetPath() {
  return fileURLToPath(new URL("./dist", import.meta.url));
}
