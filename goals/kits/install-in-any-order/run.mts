/** What this run proves is `goal.md` beside this file. */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readCapture, REPO_ROOT } from "../../lib/index.mts";
import { goal, here } from "../../lib/goal.mts";

const FIXTURE = here(import.meta.url, "fixture");
const CONFIG = join(FIXTURE, "fsdev.config.mts");
const TSX = join(REPO_ROOT, "packages/fsdev/node_modules/.bin/tsx");
const FSDEV = join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts");
const KITS = "packages/engine/src/flowstate/kits.ts";
const FILL = "packages/engine/src/folder/fill.ts";

/** The environment, without this machine's model overrides (the fixture declares no model) or a leg's own case. */
const baseEnv = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(([key, value]) => value !== undefined && !key.startsWith("FSDEV_") && key !== "GOAL_CASE" && key !== "B_FOLDER"),
  ) as Record<string, string>;

interface Run {
  status: number;
  output: unknown;
  stderr: string;
}

await goal("kits › it installs in any order", { model: "n/a", issue: "FIX-2626" })
  // Install in the order the app listed, not by `requires`.
  .control("list-order", {
    patches: [{ module: KITS, from: "const next = pending\\.findIndex\\(", to: "const next = 0 * pending.findIndex(" }],
    mustFail: ["a:entries", "a:order", "a:chain", "b:duplicate"],
  })
  // Contribute owners first, so a kit contributes before its dependents and the app fill its slots.
  .control("requires-first", {
    patches: [{ module: KITS, from: "let rank = order\\.length - 1; rank >= 0; rank--", to: "let rank = 0; rank < order.length; rank++" }],
    mustFail: ["a:chain"],
    alsoRed: ["a:entries", "a:order", "b:duplicate"],
  })
  // List no file a slot does not read: a stray file passes over in silence.
  .control("skip-unknown", {
    patches: [{ module: FILL, from: "\\(skipped\\.get\\(folder\\) \\?\\? skipped\\.set\\(folder, \\[\\]\\)\\.get\\(folder\\)!\\)\\.push", to: "[].push" }],
    mustFail: ["b:stray"],
    alsoRed: [],
  })
  .setup(({ scratch }) => ({
    /** `fsdev run <flow> <action>` against the fixture config, from `cwd`. */
    fsdev(name: string, flow: string, action: string, options: { cwd?: string; env?: Record<string, string> } = {}): Run {
      const capture = join(scratch, `${name}.json`);
      const ran = spawnSync(TSX, [FSDEV, "run", flow, action, "--input", "{}", "--config", CONFIG, "--capture", capture], {
        cwd: options.cwd ?? FIXTURE,
        env: { ...baseEnv(), ...options.env },
        encoding: "utf8",
      });
      const output = ran.status === 0 ? readCapture(capture).result.output : undefined;
      return { status: ran.status ?? 1, output, stderr: `${ran.stderr ?? ""}${ran.stdout ?? ""}` };
    },
    /** A folder holding `files` (slash paths), for a leg that needs one the fixture can't commit. */
    folderWith(name: string, files: Record<string, string>): string {
      const dir = join(scratch, name);
      for (const [file, body] of Object.entries(files)) {
        mkdirSync(join(dir, file, ".."), { recursive: true });
        writeFileSync(join(dir, file), body);
      }
      return dir;
    },
  }))
  .leg("a", "listed [d, b, c], every kit is served and b's slots are filled in requires order", ({ fsdev, check, equal, over, evidence }) => {
    const read = fsdev("a-read", "b-flow", "read");
    check("served", read.status === 0, `b-flow did not run (exit ${read.status}): ${read.stderr.slice(-400)}`);
    for (const flow of ["c-flow", "d-flow"]) {
      const ran = fsdev(`a-${flow}`, flow, "ping");
      check("served", ran.status === 0, `${flow} did not run (exit ${ran.status}): ${ran.stderr.slice(-300)}`);
    }
    const answer = (read.output ?? {}) as { greeting?: string; entries?: Record<string, string>; order?: string[] };
    const entries = over("entries · b's keyed slot", Object.entries(answer.entries ?? {}));
    const order = over("order · b's list slot", answer.order ?? []);
    check("entries", answer.entries?.d === "from d" && answer.entries?.c !== undefined, `b's keyed slot should hold c's and d's entries, got ${JSON.stringify(answer.entries)}`);
    equal("order", order, ["c", "d"], "b's list");
    // The chain: c's entry in b is built from c's own slot, which d filled.
    equal("chain", answer.entries?.c, "c carries [from d]", "c's contribution to b, carrying d's fill into c");
    equal("folder", answer.greeting, "hello from the fixture app", "b's file, read from the app's folder beside the config");
    evidence(`entries ${JSON.stringify(Object.fromEntries(entries))}, order ${JSON.stringify(order)}, greeting ${JSON.stringify(answer.greeting)}`);
  })
  .leg("b", "a stray file beside b's is a line in the install report and the app starts; two refusals, each named, and the app does not start", ({ fsdev, folderWith, fail, check, over, evidence }) => {
    const strayFolder = folderWith("stray", { "b/greeting.txt": "hi\n", "b/notes.txt": "an author's note\n" });
    const stray = fsdev("b-stray", "b-flow", "read", { env: { B_FOLDER: strayFolder } });
    const reported = new RegExp(`no slot reads 1 file in ${join(strayFolder, "b").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: notes\\.txt`);
    if (stray.status !== 0) fail("stray", `the app should start beside a stray file (exit ${stray.status}): ${stray.stderr.slice(-400)}`);
    else if (check("stray", reported.test(stray.stderr), `stderr should list notes.txt under b's folder: ${stray.stderr.slice(-400)}`)) {
      evidence(`stray: started, "${stray.stderr.match(reported)![0]}"`);
    }
    const refusals: Array<[string, Run, RegExp]> = [
      ["duplicate", fsdev("b-duplicate", "b-flow", "read", { env: { GOAL_CASE: "duplicate" } }), /slot "b\.entries": the key "c" is filled by kit "c" and by kit "d"/],
      ["unrequired", fsdev("b-unrequired", "b-flow", "read", { env: { GOAL_CASE: "unrequired" } }), /kit "e" fills slot "b\.order", but does not require kit "b"/],
    ];
    for (const [tag, ran, named] of over("refusals", refusals)) {
      if (ran.status === 0) fail(tag, `the app started and answered ${JSON.stringify(ran.output)}`);
      else if (check(tag, named.test(ran.stderr), `refused, but without naming it (${named}): ${ran.stderr.slice(-400)}`)) {
        evidence(`${tag}: refused, "${ran.stderr.match(named)![0]}"`);
      }
    }
  })
  .leg("c", "a relative scope path, run from another directory, reads that directory's folder", ({ fsdev, folderWith, check, evidence }) => {
    const elsewhere = join(folderWith("elsewhere/mine", { "b/greeting.txt": "hello from elsewhere\n" }), "..");
    const relative = fsdev("c-relative", "b-flow", "read", { cwd: elsewhere, env: { B_FOLDER: "mine" } });
    const greeting = (relative.output as { greeting?: string } | undefined)?.greeting;
    check(
      "relative",
      greeting === "hello from elsewhere",
      `expected the working directory's folder, got ${JSON.stringify(greeting)} (exit ${relative.status}) ${relative.stderr.slice(-300)}`,
    );
    evidence(`relative path from ${elsewhere} read ${JSON.stringify(greeting)}`);
  })
  .run();
