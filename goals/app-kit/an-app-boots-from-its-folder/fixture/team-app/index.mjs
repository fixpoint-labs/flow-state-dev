// The app contract `start` reads: where the built pages are (this app serves none).
import { fileURLToPath } from "node:url";

export function getAssetPath() {
  return fileURLToPath(new URL("./dist", import.meta.url));
}
