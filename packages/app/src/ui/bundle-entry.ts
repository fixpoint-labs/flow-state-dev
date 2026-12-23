/**
 * `bundleEntry`: the one bundler, for a UI slot's fill and for a plugin's
 * server code. esbuild bundles one entry with its own files and any package it
 * imports, and leaves {@link HOST_LIBRARIES} out. For the browser each host
 * library becomes a read of the page's {@link HOST_LIBRARIES_GLOBAL}, so a fill
 * uses the page's one React with no page rebuild; for node it stays an import,
 * which `importKit` resolves to the host's own copy (`host-library-hooks`).
 *
 * A **confined** build (`confine`, a plugin draft's tree) resolves every
 * import itself: a file inside the tree, a host library or a Node built-in,
 * and nothing else. It reads no `tsconfig` or `package.json`, so nothing in
 * the tree or above it changes what is bundled. Its result carries esbuild's
 * metafile, the import graph the plugin reach check reads.
 *
 * esbuild is loaded on the first call, so a kit that imports `./kit` for
 * `uiSlotValue` loads no bundler.
 */
import { createHash } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { basename, dirname, relative, resolve } from "node:path";
import type { Metafile, Plugin } from "esbuild";
import { errorText } from "@flow-state-dev/core/helpers";
import { HOST_LIBRARIES_GLOBAL, isHostLibrary } from "./contract";
import { inside } from "../real-path";

/** What {@link bundleEntry} built: the files it wrote, their content hash and esbuild's metafile, or why the entry didn't build. */
export type BundleEntryResult =
  | { readonly ok: true; readonly files: readonly string[]; readonly hash: string; readonly metafile: Metafile }
  | { readonly ok: false; readonly error: string };

/** The extensions a confined build tries, in order, for an import that names none. */
const CONFINED_EXTENSIONS = ["", ".ts", ".tsx", ".mts", ".js", ".mjs", ".jsx", ".json", "/index.ts", "/index.tsx", "/index.js", "/index.mjs"];

/**
 * Resolve every import of a confined build: a relative import to a file inside `root` (its real
 * path), a Node built-in left as an import, a host library to the next plugin; any other is refused
 * by name. Nothing is looked up in a `node_modules` or a `package.json`.
 */
function confined(root: string): Plugin {
  const realRoot = realpathSync(root);
  return {
    name: "flow-state-confined",
    setup(on) {
      on.onResolve({ filter: /.*/ }, (args) => {
        if (args.namespace !== "file") return undefined;
        if (args.kind === "entry-point") return { path: args.path };
        const spec = args.path;
        if (isHostLibrary(spec)) return undefined;
        if (isBuiltin(spec)) return { path: spec, external: true };
        const from = relative(realRoot, args.importer) || basename(args.importer);
        if (!spec.startsWith("./") && !spec.startsWith("../")) {
          return { errors: [{ text: `${from} imports "${spec}": a plugin built here imports only its own files, Node's built-ins and host libraries, never a package` }] };
        }
        const base = resolve(args.resolveDir, spec);
        for (const ext of CONFINED_EXTENSIONS) {
          const candidate = base + ext;
          let real: string;
          try {
            if (!statSync(candidate).isFile()) continue;
            real = realpathSync(candidate);
          } catch {
            continue;
          }
          if (!inside(realRoot, real)) break;
          return { path: real };
        }
        if (!inside(realRoot, base)) return { errors: [{ text: `${from} imports "${spec}", which is outside the plugin: a plugin built here imports only its own files` }] };
        return { errors: [{ text: `${from} imports "${spec}", which is no file in the plugin` }] };
      });
    },
  };
}

/**
 * The host libraries as reads of the page's table (browser), or as imports node resolves (node).
 *
 * In the browser each one is two modules. `host-library-table:<name>` is CommonJS whose exports
 * are the page's module, as the page handed it. `host-library:<name>`, which the fill imports, is
 * an ES module over it: its default is the page module's `default` (or the module itself when it
 * has none, as a CommonJS module's default is), and `export *` carries every named export. The
 * fill's imports then read as ES imports of the page's module, whatever interop esbuild would
 * apply to the fill's own package (a `"type": "module"` package reads a CommonJS default as the
 * whole module).
 */
function hostLibraries(platform: "browser" | "node"): Plugin {
  return {
    name: "flow-state-host-libraries",
    setup(on) {
      on.onResolve({ filter: /.*/ }, (args) => {
        if (args.namespace === "host-library") return { path: args.path.replace(/^table:/, ""), namespace: "host-library-table" };
        if (args.kind === "entry-point" || !isHostLibrary(args.path)) return undefined;
        return platform === "node" ? { path: args.path, external: true } : { path: args.path, namespace: "host-library" };
      });
      on.onLoad({ filter: /.*/, namespace: "host-library" }, (args) => {
        const table = JSON.stringify(`table:${args.path}`);
        return {
          contents: `import m from ${table};\nexport default "default" in m ? m.default : m;\nexport * from ${table};\n`,
          loader: "js",
        };
      });
      on.onLoad({ filter: /.*/, namespace: "host-library-table" }, (args) => {
        const table = `globalThis[${JSON.stringify(HOST_LIBRARIES_GLOBAL)}]`;
        const name = JSON.stringify(args.path);
        return {
          contents:
            `var m = ${table} && ${table}[${name}];\n` +
            `if (m === undefined) throw new Error(${JSON.stringify(`"${args.path}" is a host library this page doesn't supply.`)});\n` +
            `module.exports = m;`,
          loader: "js",
        };
      });
    },
  };
}

/**
 * Build `entry` into `outDir` as one ES module (and any stylesheet it imports),
 * {@link HOST_LIBRARIES} left out. Never throws for the entry's own code: a
 * build error, a missing entry included, is `{ ok: false, error }`, naming the
 * file and line where esbuild gives one.
 */
export async function bundleEntry(options: {
  entry: string;
  platform: "browser" | "node";
  outDir: string;
  /** Resolve every import inside this folder, a host library or a Node built-in, and read no `tsconfig` or `package.json`. */
  confine?: string;
  /** Packages left as imports, never bundled: a plugin's plugin dependencies, which the host supplies at load. */
  external?: readonly string[];
}): Promise<BundleEntryResult> {
  const { build } = await import("esbuild");
  let outputs: readonly { path: string; contents: Uint8Array }[];
  let metafile: Metafile;
  try {
    const result = await build({
      entryPoints: [options.entry],
      bundle: true,
      write: false,
      outdir: options.outDir,
      format: "esm",
      platform: options.platform,
      target: options.platform === "node" ? "node22" : "es2022",
      jsx: "automatic",
      logLevel: "silent",
      // No map on either platform: a browser fill is served to the page, and a node bundle is shared in a
      // plugin's tree; an inline map would hand either one's readers its source and its author's paths.
      sourcemap: false,
      // Drops esbuild's per-file `// <path>` comments from what the page is served; names stay readable.
      minifyWhitespace: options.platform === "browser",
      metafile: true,
      ...(options.external === undefined || options.external.length === 0 ? {} : { external: [...options.external] }),
      ...(options.confine === undefined ? {} : { absWorkingDir: realpathSync(options.confine), tsconfigRaw: "{}" }),
      plugins: [...(options.confine === undefined ? [] : [confined(options.confine)]), hostLibraries(options.platform)],
    });
    outputs = result.outputFiles;
    metafile = result.metafile;
  } catch (error) {
    return { ok: false, error: buildErrorText(error, options.entry) };
  }
  await mkdir(options.outDir, { recursive: true });
  const hash = createHash("sha256");
  for (const output of outputs) {
    hash.update(output.contents);
    await writeFile(output.path, output.contents);
  }
  return { ok: true, files: outputs.map((output) => output.path), hash: hash.digest("hex").slice(0, 16), metafile };
}

/**
 * esbuild's first error as `file:line: text`, or the error's message. Every
 * viewer of the slot reads this, and where the host keeps the fill is none of
 * theirs: the file is its name alone, and a message with no location (a
 * missing entry) reads the fill's folder, then the host's working directory,
 * as `.`.
 */
function buildErrorText(error: unknown, entry: string): string {
  const first = (error as { errors?: { text: string; location?: { file: string; line: number } | null }[] }).errors?.[0];
  if (first?.location) return `${basename(first.location.file)}:${first.location.line}: ${first.text}`;
  return withoutHostPaths(first?.text ?? errorText(error), [dirname(entry), process.cwd()]);
}

/** `text` with each of `roots` read as `.`, the first that matches first. */
function withoutHostPaths(text: string, roots: readonly string[]): string {
  return roots.reduce((out, root) => out.split(root).join("."), text);
}
