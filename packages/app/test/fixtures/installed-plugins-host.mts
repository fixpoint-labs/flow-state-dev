/**
 * A host process for the plugins already installed and enabled in the user scope (`$HOME`),
 * under plain node: imports their kits through `pluginKits`, as a host's start does, and prints,
 * for each kit, which loaded kit each value of its `imports` export is (by identity), or null, and
 * its `values` export when it has one.
 * Run outside vitest, whose own resolver would answer for the bundles.
 */
import { join } from "node:path";
import { checkPlugin, pluginKits, readEnables } from "../../src/host/index";

try {
  const scopes = [{ path: join(process.env.HOME!, ".flow-state"), scope: "user" as const }];
  const kits = await pluginKits({ scopes, trusted: () => true, enables: readEnables, plugin: checkPlugin });
  const imports = (kit: unknown) => ((kit as { imports?: Record<string, unknown> }).imports ?? {});
  console.log(
    JSON.stringify(
      kits.map(({ name, kit }) => {
        // A kit's `values` export, when it has one: what its other imports (its libraries) gave it, printed as they are.
        const values = (kit as { values?: unknown }).values;
        return { name, imports: Object.fromEntries(Object.entries(imports(kit)).map(([key, value]) => [key, kits.find((other) => other.kit === value)?.name ?? null])), ...(values === undefined ? {} : { values }) };
      }),
    ),
  );
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
