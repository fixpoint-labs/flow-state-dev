/**
 * Workstation's pages, built from this checkout into `argv[2]` with Workstation's own Vite config, and
 * `argv[3]`'s patches (JSON `[{ module, from, to }]`, `module` from the checkout root) applied to
 * the source as Vite reads it. A control on what the browser does (`no-tick`) patches the pages
 * this way; the checkout is never written. Run by `run.mts` in its own process, with `NODE_ENV`
 * production, so the run's own process stays as it was.
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { repoPath } from "../../lib/index.mts";

const PACKAGE = repoPath("packages", "workstation");
const [outDir, patchesJson] = process.argv.slice(2);
if (outDir === undefined) throw new Error("pages.mts: name the folder to build into");
const patches = JSON.parse(patchesJson ?? "[]") as { module: string; from: string; to: string }[];
const vite = (await import(pathToFileURL(createRequire(join(PACKAGE, "package.json")).resolve("vite")).href)) as { build(config: Record<string, unknown>): Promise<unknown> };
const seen = new Set<string>();
await vite.build({
  root: PACKAGE,
  configFile: join(PACKAGE, "vite.config.ts"),
  logLevel: "error",
  build: { outDir, emptyOutDir: true },
  plugins: [
    {
      name: "goal-patches",
      enforce: "pre",
      transform(code: string, id: string) {
        const mine = patches.filter((patch) => id.split("?")[0] === repoPath(patch.module));
        if (mine.length === 0) return null;
        let out = code;
        for (const patch of mine) {
          if (!new RegExp(patch.from).test(out)) throw new Error(`pages.mts: ${patch.module} has nothing matching /${patch.from}/`);
          out = out.replace(new RegExp(patch.from, "g"), patch.to);
          seen.add(patch.module);
        }
        return out;
      },
    },
  ],
});
const missed = patches.filter((patch) => !seen.has(patch.module));
if (missed.length > 0) throw new Error(`pages.mts: the build never read ${missed.map((patch) => patch.module).join(", ")}`);
console.log(outDir);
