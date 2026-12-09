/**
 * Loading a kit's TypeScript: `kit.ts`, its blocks, and the merged tree's `workforce.gen.ts`.
 *
 * A kit folder has no `node_modules` and no `package.json`, so two things are set up once per
 * process. tsx compiles TypeScript on import. A resolve hook, for a file inside a folder given to
 * {@link allowKitCode}, loads `.ts` as an ES module and resolves `@flow-state-dev/teammates` and
 * `zod` from this copy of Teammates, so a kit's blocks are made by the same framework the server
 * runs. Any other bare import from a kit is refused, naming the file and the import.
 */
import { registerHooks } from "node:module";
import { join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { packageRoot } from "../package-root.ts";
import { nativeImport } from "./native-import.ts";

/** The bare imports a kit may use: the SDK and zod. `pack` refuses the same ones the loader does. */
export const MAPPED = /^(@flow-state-dev\/teammates|zod)(\/.*)?$/;
/** What a kit's code may import, in words, for the loader's and `pack`'s refusals. */
export const KIT_IMPORTS = "@flow-state-dev/teammates, zod, Node's built-ins (node:) and its own files";
const TYPESCRIPT = /\.[cm]?tsx?$/;

const roots = new Set<string>();
let ready: Promise<void> | undefined;

const under = (url: string | undefined) => url !== undefined && url.startsWith("file:") && [...roots].some((root) => url.startsWith(root));
const isBare = (specifier: string) => !/^(\.|\/|[a-z][a-z0-9+.-]*:)/i.test(specifier);

/** Whether a kit's code may import `specifier`: its own files, Node's modules, and the SDK and zod. `pack` checks a kit's files against it too. */
export const kitCodeMayImport = (specifier: string): boolean => !isBare(specifier) || MAPPED.test(specifier);

/** A bare import from a kit that a kit can't make. */
class KitImportError extends Error {
  constructor(
    readonly file: string,
    readonly specifier: string,
  ) {
    super(`${file} imports "${specifier}", which a kit can't. A kit imports ${KIT_IMPORTS}.`);
    this.name = "KitImportError";
  }
}

/** Let the code in `dir` load: its TypeScript compiled, its SDK imports mapped to this copy. */
export async function allowKitCode(dir: string): Promise<void> {
  roots.add(pathToFileURL(dir.endsWith(sep) ? dir : dir + sep).href);
  ready ??= setUp();
  await ready;
}

/** Import the kit module at `file`, which must be inside a folder given to {@link allowKitCode}. */
export async function importKitModule(file: string): Promise<Record<string, unknown>> {
  return (await nativeImport(pathToFileURL(file).href)) as Record<string, unknown>;
}

async function setUp(): Promise<void> {
  const anchor = pathToFileURL(join(packageRoot(import.meta.url), "package.json")).href;
  registerHooks({
    resolve(specifier, context, next) {
      if (under(context.parentURL) && isBare(specifier)) {
        if (!kitCodeMayImport(specifier)) throw new KitImportError(fileURLToPath(context.parentURL!), specifier);
        return next(specifier, { ...context, parentURL: anchor });
      }
      // A kit's TypeScript is an ES module wherever it is imported from: no package.json says so.
      const resolved = next(specifier, context);
      return under(resolved.url) && TYPESCRIPT.test(new URL(resolved.url).pathname) ? { ...resolved, format: "module-typescript" } : resolved;
    },
  });
  // Running from source, the command has already registered tsx; from the build, this is where it starts.
  const { register } = await import("tsx/esm/api");
  register();
}
