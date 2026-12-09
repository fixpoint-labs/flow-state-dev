/**
 * The example kit in `examples/kits/release-notes`: it runs in an app folder as shipped, packs with
 * no import a friend's Teammates lacks, type-checks where a friend installs it (the editor config
 * `kit add` writes resolves its imports), and its tool groups changes as its README says.
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scriptedModels } from "../../../../labs/test-support/contract";
import { notesOf } from "../../examples/kits/release-notes/lib/notes.ts";
import { initAppFolder } from "../../server/init.ts";
import { installKitFile, packKit } from "../../server/kits/share.ts";
import { openTeammatesApp } from "../../server/open.ts";

const EXAMPLE = new URL("../../examples/kits/release-notes", import.meta.url).pathname;
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("the release-notes example kit", () => {
  it("runs in an app folder as shipped, and packs", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-example-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const appDir = join(root, "app");
    initAppFolder(appDir);
    cpSync(EXAMPLE, join(appDir, "kits", "release-notes"), { recursive: true });
    const app = await openTeammatesApp(appDir, { env: { PATH: process.env.PATH }, modelResolver: scriptedModels({}) as never, scriptedHarnessStepMs: 50 });
    cleanups.push(() => app.state.dispose().catch(() => {}));
    const packed = await packKit(appDir, "release-notes", join(root, "packed"));
    expect(packed.files).toContain("workforce/blocks/group-changes.ts");

    const friend = join(root, "friend");
    initAppFolder(friend);
    await installKitFile(friend, packed.file);
    const installed = join(friend, "kits", "release-notes");
    expect(existsSync(join(installed, "tsconfig.json"))).toBe(true);
    // The compiler the repo installs as `typescript`, by its own `bin` (the TypeScript 6 package calls it `tsc6`).
    const ts = createRequire(import.meta.url).resolve("typescript/package.json");
    const tsc = join(dirname(ts), Object.values(JSON.parse(readFileSync(ts, "utf8")).bin as Record<string, string>)[0]!);
    // Throws with tsc's report when an import doesn't resolve or a type is wrong.
    execFileSync(process.execPath, [tsc, "-p", installed], { encoding: "utf8" });
  }, 60_000);

  it("groups changes by the word each starts with, Changed when none names a section", () => {
    expect(notesOf("1.4.0", ["Fixed a crash on start", "Adds dark mode", "Faster search", " "])).toBe(
      "## 1.4.0\n\n### Added\n\n- Adds dark mode\n\n### Changed\n\n- Faster search\n\n### Fixed\n\n- Fixed a crash on start",
    );
  });
});
