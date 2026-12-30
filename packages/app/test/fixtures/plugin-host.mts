/**
 * A host process for one plugin, under plain node: pack the plugin folder
 * `argv[2]` into `argv[3]`, add it to the user scope (`$HOME`) and import its
 * kit through `pluginKits`, as a host's start does. Prints the kit's name and
 * whether its config schema is this host's zod; a failure goes to stderr.
 * Run outside vitest, whose own resolver would answer for the bundle.
 */
import { join } from "node:path";
import { z } from "zod";
import { addPlugin, checkPlugin, packPlugin, pluginKits, readEnables } from "../../src/host/index";

const [dir, outDir] = process.argv.slice(2) as [string, string];
try {
  const { file } = await packPlugin(dir, outDir);
  await addPlugin(file, { workingRoot: process.cwd(), principals: "single", scope: "user", allow: () => true });
  const scopes = [{ path: join(process.env.HOME!, ".flow-state"), scope: "user" as const }];
  const kits = await pluginKits({ scopes, trusted: () => true, enables: readEnables, plugin: checkPlugin });
  console.log(JSON.stringify(kits.map(({ kit }) => ({ kitName: kit.kitName, hostZod: kit.configSchema instanceof z.ZodType }))));
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
