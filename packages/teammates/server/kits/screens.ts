/**
 * Each kit's screens, built when the server starts: its `components.tsx` bundled with esbuild into
 * one browser module, and the Tailwind classes its files use compiled against the page's theme.
 * `react`, `react-dom` and `@flow-state-dev/teammates/ui` resolve to the page's own copies, which
 * the page puts on {@link KIT_RUNTIME_GLOBAL}; a kit's own files bundle in; any other bare import is
 * refused, naming it. A kit whose screens don't build keeps its error, which the Kits screen shows,
 * and the server starts anyway: screens are never why a team can't run.
 *
 * The server serves the results at `<KIT_SCREENS_PATH><kit>.js` and `.css` ({@link KitScreens.file}),
 * each address carrying its content's hash, so a rebuilt kit is never read from a cache.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { build, type Plugin } from "esbuild";
import { compile } from "tailwindcss";
import { KIT_RUNTIME_GLOBAL, KIT_RUNTIME_MODULES } from "./runtime-contract.ts";
import { kitTheme } from "./kit-theme.ts";
import type { InstalledKit } from "./manifest.ts";

/** Where the page fetches a kit's built screens from. */
export const KIT_SCREENS_PATH = "/api/flows/teammates-kit-screens/";

/** A kit's screens as the page loads them: the module and its stylesheet, or why they didn't build. */
export type KitScreensEntry = { readonly url: string; readonly css: string | null } | { readonly error: string };

/** Every kit's screens, and the built files behind their addresses. */
export interface KitScreens {
  /** By kit name: only kits with a `components.tsx`. */
  readonly urls: Readonly<Record<string, KitScreensEntry>>;
  /** The built file a `<KIT_SCREENS_PATH><name>` path names, or `undefined` when there is none. */
  file(name: string): { readonly path: string; readonly type: string } | undefined;
}

const TYPES: Record<string, string> = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

/** Build the screens of `kits` into `outDir`, which is emptied first. Never throws for a kit's code. */
export async function buildKitScreens(kits: readonly InstalledKit[], outDir: string): Promise<KitScreens> {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const urls: Record<string, KitScreensEntry> = {};
  const files = new Map<string, { path: string; type: string }>();
  let theme: string | undefined;
  for (const kit of kits) {
    if (kit.screensFile === undefined) continue;
    const name = kit.manifest.name;
    try {
      const { js, sources } = await bundle(kit);
      theme ??= kitTheme();
      const css = await compileClasses(sources, theme);
      const put = (ext: ".js" | ".css", text: string) => {
        const path = join(outDir, `${name}${ext}`);
        writeFileSync(path, text);
        files.set(`${name}${ext}`, { path, type: TYPES[ext]! });
        return `${KIT_SCREENS_PATH}${name}${ext}?v=${createHash("sha256").update(text).digest("hex").slice(0, 12)}`;
      };
      urls[name] = { url: put(".js", js), css: css === "" ? null : put(".css", css) };
    } catch (error) {
      urls[name] = { error: (error as Error).message };
    }
  }
  return { urls, file: (path) => files.get(path) };
}

/** The bare imports a kit's screens may make, each read off the page's runtime. */
const runtimeModules: Plugin = {
  name: "teammates-kit-runtime",
  setup(on) {
    on.onResolve({ filter: /.*/ }, (args) => {
      if (args.kind === "entry-point" || /^(\.|\/|[a-zA-Z]:[\\/])/.test(args.path)) return undefined;
      if ((KIT_RUNTIME_MODULES as readonly string[]).includes(args.path)) return { path: args.path, namespace: "kit-runtime" };
      return { errors: [{ text: `"${args.path}" can't be imported by a kit's screens. They import react, react-dom, @flow-state-dev/teammates/ui and the kit's own files.` }] };
    });
    on.onLoad({ filter: /.*/, namespace: "kit-runtime" }, (args) => ({
      contents: `module.exports = globalThis[${JSON.stringify(KIT_RUNTIME_GLOBAL)}][${JSON.stringify(args.path)}];`,
      loader: "js",
    }));
  },
};

/** `kit`'s `components.tsx` as one browser module, and the kit files it is made of. */
async function bundle(kit: InstalledKit): Promise<{ js: string; sources: string[] }> {
  const result = await build({
    entryPoints: [kit.screensFile!],
    absWorkingDir: kit.dir,
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    metafile: true,
    logLevel: "silent",
    sourcemap: "inline",
    sourceRoot: `kits/${kit.manifest.name}/`,
    plugins: [runtimeModules],
  }).catch((error: { errors?: { text: string; location?: { file: string; line: number } | null }[] }) => {
    const first = error.errors?.[0];
    if (first === undefined) throw error;
    const where = first.location ? `${join("kits", kit.manifest.name, first.location.file)}:${first.location.line}: ` : "";
    throw new Error(`${where}${first.text}`);
  });
  const sources = Object.keys(result.metafile.inputs)
    .filter((input) => !input.startsWith("kit-runtime:"))
    .map((input) => join(kit.dir, input));
  const outside = sources.find((file) => relative(kit.dir, file).split(sep)[0] === "..");
  if (outside !== undefined) throw new Error(`kits/${kit.manifest.name}/${relative(kit.dir, kit.screensFile!)} imports ${outside}, outside the kit. A kit's screens import only the kit's own files.`);
  return { js: result.outputFiles[0]!.text, sources };
}

const require = createRequire(import.meta.url);

/** The Tailwind classes `sources` use, compiled against Tailwind's theme and the page's `theme`. Empty when they use none. */
async function compileClasses(sources: readonly string[], theme: string): Promise<string> {
  const candidates = new Set<string>();
  for (const file of sources) for (const token of readFileSync(file, "utf8").split(/[\s"'`{}<>;=]+/)) if (token !== "") candidates.add(token);
  const compiler = await compile(`@layer theme, base, components, utilities;\n@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/utilities.css" layer(utilities);\n${theme}`, {
    base: dirname(require.resolve("tailwindcss/package.json")),
    loadStylesheet: async (id, base) => {
      const path = require.resolve(id, { paths: [base] });
      return { path, base: dirname(path), content: readFileSync(path, "utf8") };
    },
  });
  const css = compiler.build([...candidates]);
  // Only the declared layers and the theme's variables: the kit uses no class Tailwind knows.
  return /\.[^\s{]+\s*\{/.test(css) ? css : "";
}
