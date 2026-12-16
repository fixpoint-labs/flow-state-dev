/**
 * The week's three drifted sentences, as a check.
 *
 * Exit 0 when none of them remain. Exit 1 on today's main: the pending release
 * notes still teach `.hook(`, the architecture overview still says the engine
 * reads a kit's folder, and a hire error still names `readWorkforce`.
 *
 * The removal note (`a-hook-is-placed-as-a-block.md`) is not a hit. Its job is
 * to show the old call beside the replacement.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../../..");

/**
 * `readWorkforce` as a whole word, so `readWorkforceRoster` is not a hit.
 * @type {{ file: string; needle: string | RegExp; why: string }[]}
 */
const hits = [
  {
    file: ".changeset/a-capability-preset-fills-a-hook.md",
    needle: ".hook(answerCompleted",
    why: "a pending note teaches the placement FIX-3196 removed",
  },
  {
    file: ".changeset/memory-records-through-its-capability.md",
    needle: ".hook(answerCompleted",
    why: "a pending note teaches the placement FIX-3196 removed, in place of .sideChain",
  },
  {
    file: "docs/architecture/overview.md",
    needle: "reads a kit's folder",
    why: "the locked boundary still describes a kit-owned folder",
  },
  {
    file: "packages/workforce/src/loader/structural-directory.ts",
    needle: "kit's folder reader",
    why: "the codegen comment still says every kit has a folder reader",
  },
  {
    file: "packages/workforce/src/worker-packages.ts",
    needle: /\breadWorkforce\b/,
    why: "a hire error names an export FIX-3172 removed",
  },
  {
    file: "packages/workforce/src/worker-packages.ts",
    needle: "packageErrors",
    why: "a hire error names a field that is not on the roster",
  },
  {
    file: "packages/workforce/src/manifest.ts",
    needle: /\breadWorkforce\b/,
    why: "WorkerManifest's comments name the removed export",
  },
  {
    file: "packages/workforce/src/hire.ts",
    needle: /\breadWorkforce\b/,
    why: "a comment names the removed export",
  },
  {
    file: "packages/workforce/src/workers/installation.ts",
    needle: /\breadWorkforce\b/,
    why: "a comment names the removed export",
  },
  {
    file: "packages/workforce/test/worker-packages.test.ts",
    needle: "packageErrors",
    why: "a test pins the dead field name",
  },
];

const found = [];
for (const hit of hits) {
  const text = readFileSync(join(root, hit.file), "utf8");
  const bad = typeof hit.needle === "string" ? text.includes(hit.needle) : hit.needle.test(text);
  if (bad) found.push(`${hit.file}: ${hit.why}`);
}

if (found.length === 0) {
  console.log("PASS");
  process.exit(0);
}
console.log(`FAIL · ${found.length}`);
for (const line of found) console.log(line);
process.exit(1);
