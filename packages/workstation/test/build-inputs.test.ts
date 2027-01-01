/**
 * The super app's `dev` rebuilds a page build that is older than its source,
 * because a stale build reads keys the host no longer publishes and shows
 * empty screens as if the host had no data. What tells it so: the record a
 * build writes of the source files it was made from, checked against those
 * files now. Built here with real Vite over a two-file app, so the record is
 * the one a build actually writes.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { BUILD_INPUTS_FILE, recordBuildInputs, staleBuildInputs } from "../../../scripts/build-inputs.mjs";

let repo: string;
afterEach(() => rmSync(repo, { recursive: true, force: true }));

/** A two-file app in a fresh "repository", built into `app/dist`. */
async function builtApp(
  options: { editDuringBuild?: boolean } = {},
): Promise<{ dist: string; keys: string; config: string; theme: string }> {
  // The real path: Vite names each file by its real path, so a root reached through a link (`tmpdir()` on macOS) reads as outside itself.
  repo = realpathSync(mkdtempSync(join(tmpdir(), "build-inputs-")));
  const app = join(repo, "app");
  mkdirSync(join(app, "src"), { recursive: true });
  // The key lives in a second module, as the inventory pattern lives in reads.ts.
  const keys = join(app, "src/keys.ts");
  writeFileSync(keys, 'export const WORKERS = "inventory/workers/*";\n');
  // A stylesheet the page's own stylesheet pulls in with `@import`, as the labs' themes are.
  const theme = join(app, "src/theme.css");
  writeFileSync(theme, ":root { --accent: blue; }\n");
  writeFileSync(join(app, "src/style.css"), '@import "./theme.css";\nbody { color: var(--accent); }\n');
  writeFileSync(join(app, "src/main.ts"), 'import "./style.css";\nimport { WORKERS } from "./keys";\ndocument.title = WORKERS;\n');
  writeFileSync(join(app, "index.html"), '<!doctype html><script type="module" src="/src/main.ts"></script>\n');
  // A config file of its own, so the record has one to vouch for.
  const config = join(app, "vite.config.mjs");
  writeFileSync(config, "export default {};\n");
  const dist = join(app, "dist");
  // Someone saving keys.ts after Vite has read it: the bundle has the old key.
  const editor = {
    name: "edit-during-build",
    transform(_code: string, id: string) {
      if (options.editDuringBuild === true && id === keys) writeFileSync(keys, 'export const WORKERS = "inventory/edited/*";\n');
    },
  };
  await build({ root: app, logLevel: "silent", configFile: config, plugins: [editor, recordBuildInputs({ repoRoot: repo })] });
  return { dist, keys, config, theme };
}

describe("a page build's record of its source", () => {
  it("vouches for a build whose source hasn't changed", async () => {
    const { dist } = await builtApp();
    expect(staleBuildInputs(dist, repo)).toBeUndefined();
  });

  it("names an imported source file that changed since the build, the way a rename leaves the old key in the bundle", async () => {
    const { dist, keys } = await builtApp();
    writeFileSync(keys, 'export const WORKERS = "inventory/renamed/*";\n');
    expect(staleBuildInputs(dist, repo)).toBe("app/src/keys.ts changed since it was built");
  });

  it("names a stylesheet pulled in by a CSS @import, which the bundle inlines without making it a module", async () => {
    const { dist, theme } = await builtApp();
    writeFileSync(theme, ":root { --accent: red; }\n");
    expect(staleBuildInputs(dist, repo)).toBe("app/src/theme.css changed since it was built");
  });

  it("names a source file that is gone, and ignores one rewritten with the same contents", async () => {
    const { dist, keys } = await builtApp();
    writeFileSync(keys, 'export const WORKERS = "inventory/workers/*";\n');
    expect(staleBuildInputs(dist, repo)).toBeUndefined();
    unlinkSync(keys);
    expect(staleBuildInputs(dist, repo)).toBe("app/src/keys.ts is gone since it was built");
  });

  it("names the Vite config when it changed, since it shapes the output from outside the module graph", async () => {
    const { dist, config } = await builtApp();
    writeFileSync(config, 'export default { base: "/elsewhere/" };\n');
    expect(staleBuildInputs(dist, repo)).toBe("app/vite.config.mjs changed since it was built");
  });

  it("writes no record when a source file changed while the build ran, so that build counts as stale", async () => {
    const { dist } = await builtApp({ editDuringBuild: true });
    expect(staleBuildInputs(dist, repo)).toMatch(/no build-inputs\.json/);
  });

  it("counts a build with no record as stale, since nothing says what it was built from", async () => {
    const { dist } = await builtApp();
    unlinkSync(join(dist, BUILD_INPUTS_FILE));
    expect(staleBuildInputs(dist, repo)).toMatch(/no build-inputs\.json/);
  });
});
