/**
 * Pack the plugin folder `argv[2]` into `argv[3]` under plain node, as its author's `pack` does:
 * prints the packed plugin's name; a failure goes to stderr. Run outside vitest, whose own resolver
 * would answer for the bundles pack imports to check the kit.
 */
import { packPlugin } from "../../src/host/index";

const [dir, outDir] = process.argv.slice(2) as [string, string];
try {
  console.log(JSON.stringify({ name: (await packPlugin(dir, outDir)).name }));
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
