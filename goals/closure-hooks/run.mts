/**
 * Goal check: the hooks epic's closure. On one `main` commit, the jobs that
 * were wired by hand are fills in the apps that had them, each stops when its
 * fill is removed, and the attach count read from the code is 8, not 14.
 * See goal.md for the contract.
 *
 *   pnpm tsx goals/closure-hooks/run.mts                 every leg, this checkout
 *   GOAL_LEG=count|a|b|c|rerun|sweep …                   one leg (GOAL_LEGS=a,b for several)
 *   GOAL_CONTROL=no-capture|no-report-fill|no-mark|keep-row-7 …
 *   GOAL_COMMIT=9745fb55fb …                            the pinned base (GOAL_CONTROL=base is the same run)
 *
 * Legs a, b and c call a real model. The count, the re-run of the lifecycle goal
 * and the sweep's probes need none.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import ts from "typescript";
import { errorText } from "@flow-state-dev/core/helpers";
import { REPO_ROOT, repoPath } from "../lib/paths.mts";
import { checkoutFor } from "../lib/checkout.mts";
import { controlHeld, goal } from "../lib/goal.mts";
import { count, describeCount, indexTree, PLANT_ROW_7 } from "./count.mts";
import { CODER_SHAPE, FILE_TRIES, fileFromLine, occurrencesOf, serveDevteam, waitFor, type Row, type ServedDevteam } from "./devteam.mts";

/** The epic's pinned base: `main` as the closure's spec was written, count 14. */
const BASE = "9745fb55fb";

// GOAL_LEG is the spec's name for the DSL's GOAL_LEGS; GOAL_COMMIT is the base control.
if ((process.env.GOAL_LEG ?? "") !== "" && process.env.GOAL_LEGS === undefined) process.env.GOAL_LEGS = process.env.GOAL_LEG;
if ((process.env.GOAL_COMMIT ?? "") !== "" && (process.env.GOAL_CONTROL ?? "") === "") process.env.GOAL_CONTROL = "base";
const ON_BASE = process.env.GOAL_CONTROL === "base";
/** The commit a base run reads; `undefined` reads this checkout. */
const COMMIT = ON_BASE ? (process.env.GOAL_COMMIT || BASE) : undefined;

const OWN_FILLS = "packages/workforce/src/workers/own-fills.ts";
const PROBES = repoPath("goals", "closure-hooks", "probes.mts");
const HOOK_FILLS_TEST = repoPath("packages", "workforce", "test", "workforce-hook-fills.test.ts");
const CHILD_GOALS = {
  lifecycle: repoPath("goals", "hooks", "a-lifecycle-point-takes-a-list", "run.mts"),
  memory: repoPath("goals", "memory", "capture-rides-the-mixin", "run.mts"),
} as const;

// ---- helpers ----------------------------------------------------------------

/** Run a child goal in its own process; its verdict lines and exit code. */
function childGoal(file: string, env: Record<string, string>): { status: number; output: string } {
  const clean = { ...process.env };
  // The closure's own switches never reach a child goal: each child reads its own.
  for (const key of ["GOAL_LEG", "GOAL_LEGS", "GOAL_CONTROL", "GOAL_COMMIT", "GOAL_MODULE_PATCH", "NODE_OPTIONS"]) delete clean[key];
  if (process.env.NODE_OPTIONS !== undefined && process.env.GOAL_MODULE_PATCH === undefined) clean.NODE_OPTIONS = process.env.NODE_OPTIONS;
  const child = spawnSync(process.execPath, [...process.execArgv, file], { env: { ...clean, ...env }, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const output = `${child.stdout ?? ""}${child.stderr ?? ""}`;
  process.stderr.write(output.split("\n").filter((l) => /^(PASS|FAIL|CAN'T TELL|CONTROL|  - )/.test(l)).join("\n") + "\n");
  return { status: child.status ?? 1, output };
}

/** The memory goal's tags, the ones leg a maps onto its own. */
const MEMORY_TAGS = ["a:recalled", "b:once", "c:listed-once", "d:titled"];

/** A child goal's failure lines under no tag in `known`: a throw, a CAN'T TELL, anything leg a can't map. */
const unmappedFailures = (output: string, known: readonly string[]) =>
  output.split("\n").filter((l) => l.startsWith("  - ") && !known.some((t) => l.startsWith(`  - ${t}`))).map((l) => l.slice(4));

/** A child goal's failure lines under `tag` (`a:recalled`, `c:listed-once`…). */
const failuresTagged = (output: string, tag: string) => output.split("\n").filter((l) => l.startsWith(`  - ${tag}`)).map((l) => l.slice(4));

/**
 * The board-imports check from the kit-fills test (`workforce-hook-fills.test.ts`,
 * "the conversation board's imports"), run against `src`. Its body is read from
 * that test file and run as written, so the check has one copy; only `SRC` is
 * pointed at the tree under test, which may be another commit's.
 */
function boardImports(src: string): { ok: boolean; detail: string } {
  const text = readFileSync(HOOK_FILLS_TEST, "utf8");
  const start = text.indexOf(`describe("the conversation board's imports"`);
  if (start === -1) throw new Error("setup: the board-imports test is not in workforce-hook-fills.test.ts");
  let depth = 0;
  let end = start;
  for (let i = text.indexOf("{", start); i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) {
      end = text.indexOf(";", i) + 1;
      break;
    }
  }
  // The test is TypeScript; its body runs here as JavaScript, annotations stripped.
  const block = ts.transpileModule(text.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let result = { ok: false, detail: "the test body never ran" };
  const describe = (_name: string, body: () => void) => body();
  const it = (_name: string, body: () => void) => {
    try {
      body();
      result = { ok: true, detail: "no import of error-reporter/ or subscriptions/" };
    } catch (error) {
      result = { ok: false, detail: errorText(error) };
    }
  };
  const expect = (actual: unknown) => ({
    toEqual: (expected: unknown) => {
      if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`imports under conversation-board/: ${JSON.stringify(actual)}; the test allows ${JSON.stringify(expected)}`);
    },
  });
  new Function("describe", "it", "expect", "readdirSync", "readFileSync", "join", "SRC", block)(describe, it, expect, readdirSync, readFileSync, join, src);
  return result;
}

/** The request that took a row's notice of `ending`, and the request its ending landed during, from the row's own metadata. */
function noticeOf(row: Row, ending: string): { takenBy?: string; landedDuring?: string; owed: boolean } {
  const meta = row.metadata ?? {};
  const entry = (prefix: string) => Object.entries(meta).find(([k, v]) => k.startsWith(prefix) && k.endsWith(`:${ending}`) && v !== null)?.[1] as Record<string, any> | undefined;
  return { takenBy: entry("noticeTaken:")?.by, landedDuring: entry("noticeDeferred:")?.whileRunning, owed: entry("noticeOwed:") !== undefined };
}

const marker = (what: string) => `mk-${what}-${randomBytes(3).toString("hex")}`;
const line = (task: string) => `File a coder task now in the storefront project. ${CODER_SHAPE} Task, word for word: ${task}`;

// ---- the goal -----------------------------------------------------------------

type Shared = { root: string; describe: string; lab: () => Promise<ServedDevteam>; leg: Record<string, { status: number; output: string }> };

await goal("closure-hooks › it proves hooks across three apps", { model: "openai/gpt-6-luna (the EM's and the apps' own files)", issue: "FIX-3136", needs: ["AI_GATEWAY_API_KEY"] })
  .control("base", {
    mustFail: ["count:after-pattern", "a:listed-once", "b:no-board-import", "c:links-stamped"],
    legs: ["count", "a", "b", "c"],
  })
  .control("no-capture", { mustFail: ["a:recalled"], legs: ["a"] })
  .control("no-report-fill", {
    patches: [{ module: OWN_FILLS, from: "\\{ hook: WORKFORCE_HOOK_POINTS\\.taskSettled, block: reportTaskFailureFill \\},", to: "" }],
    mustFail: ["b:one-report"],
    legs: ["b"],
  })
  .control("no-mark", {
    patches: [{ module: OWN_FILLS, from: "\\{ hook: WORKFORCE_HOOK_POINTS\\.requestStarted, block: markUserTurnFill \\},", to: "" }],
    mustFail: ["c:links-stamped", "c:ending-taken"],
    legs: ["c"],
  })
  .control("keep-row-7", { mustFail: ["count:after-pattern"], legs: ["count"] })
  // The goal's own check: with the entry task no longer slow, its ending lands during the line's
  // request, so no try reaches the entry site, and leg b must say so rather than grade the take alone.
  .control("no-entry-site", { mustFail: ["b:entry-reached"], legs: ["b"] })
  .setup(async ({ scratch, host, say }): Promise<Shared> => {
    const tree = checkoutFor(COMMIT, "closure");
    say(`tree: ${tree.describe}`);
    let served: ServedDevteam | undefined;
    return {
      root: tree.root,
      describe: tree.describe,
      leg: {},
      // One devteam per run, served on first use: legs b and c share it.
      lab: async () => (served ??= await serveDevteam({ root: tree.root, scratch: join(scratch, `lab-${Date.now()}`), host })),
    };
  })
  .leg("count", "the attach mechanisms, read from the source tree: 14 on the base, 8 after", ({ control, check, over, evidence, say }) => {
    const index = indexTree(COMMIT);
    if (control === "keep-row-7") index.set(...PLANT_ROW_7);
    const after = count(index, "after");
    say(`\n${describeCount(after)}`);
    over("rows probed", after.rows);
    if (check("after-pattern", after.failures.length === 0, after.failures.join("; "))) evidence(`count ${after.count}: rows 1-7 absent, 8-14 present, defineHook exported`);
    const before = count(indexTree(BASE), "before");
    if (check("before-14", before.failures.length === 0, `on ${BASE}: ${before.failures.join("; ")}`)) evidence(`${BASE} counts ${before.count}, rows 1-14 present, hooks absent`);
  })
  .leg("a", "memory listed once is recalled in a new session in three apps (the memory goal, re-run)", ({ control, check, evidence, leg }) => {
    if (ON_BASE) {
      const base = childGoal(CHILD_GOALS.memory, { GOAL_CONTROL: "main", GOAL_COMMIT: COMMIT! });
      const hits = failuresTagged(base.output, "c:listed-once");
      const unknown = unmappedFailures(base.output, MEMORY_TAGS);
      check("ran", (base.status === 0 || base.status === 1) && unknown.length === 0, `the memory goal's main control exited ${base.status}: ${unknown.slice(0, 3).join(" | ")}`);
      check("listed-once", hits.length === 0, hits.join(" | "));
      return;
    }
    const run = childGoal(CHILD_GOALS.memory, control === "no-capture" ? { GOAL_CONTROL: "no-capture" } : {});
    leg.memory = run;
    const tagged = (tag: string) => failuresTagged(run.output, tag);
    // A child that crashed or couldn't tell exits non-zero with no tag this leg maps: that is never a pass.
    const unknown = unmappedFailures(run.output, MEMORY_TAGS);
    const verdictLine = run.output.split("\n").some((l) => /^(PASS|FAIL) —/.test(l));
    const clean = run.status === 0 ? verdictLine : run.status === 1 && verdictLine && unknown.length === 0 && MEMORY_TAGS.some((t) => tagged(t).length > 0);
    check("ran", clean, `the memory goal exited ${run.status}${verdictLine ? "" : " with no verdict"}: ${(unknown.length > 0 ? unknown : run.output.split("\n").filter((l) => /CAN'T TELL|threw|Error/.test(l))).slice(0, 3).join(" | ")}`);
    check("recalled", tagged("a:recalled").length === 0, tagged("a:recalled").join(" | "));
    check("once", tagged("b:once").length === 0, tagged("b:once").join(" | "));
    check("listed-once", tagged("c:listed-once").length === 0, tagged("c:listed-once").join(" | "));
    check("titled", tagged("d:titled").length === 0, tagged("d:titled").join(" | "));
    if (run.status === 0) evidence(run.output.split("\n").find((l) => l.startsWith("PASS"))!.slice(0, 220));
  })
  .leg("b", "a failed task reaches the Error Reporter once; the board imports no reporter", async ({ root, lab, control, check, evidence }) => {
    const imports = boardImports(join(root, "packages", "workforce", "src"));
    if (check("no-board-import", imports.ok, imports.detail)) evidence(`board imports: ${imports.detail}`);
    if (ON_BASE) return;

    const devteam = await lab();
    // Each site is graded on its own. One budget of FILE_TRIES covers both a filing the EM
    // declines and a filed task whose ending lands at the other site; a site no try reaches fails.
    const sites = {
      // The ending lands while the user's own request runs, and that request's take settles it.
      take: (mark: string) => `Rebuild the cart badge [throws:${mark}] (issue slug cart-badge).`,
      // The ending lands after the turn, and the board's notice entry settles it.
      entry: (mark: string) => `Rebuild the cart footer ${control === "no-entry-site" ? "" : "[slow:20] "}[throws:${mark}] (issue slug cart-footer).`,
    } as const;
    for (const [site, task] of Object.entries(sites)) {
      let used = 0;
      let missed = "no try was made";
      let reached: { row: Row; requestId: string } | undefined;
      while (used < FILE_TRIES && reached === undefined) {
        const filed = await fileFromLine(devteam, line(task(marker(site))), FILE_TRIES - used);
        used += filed.tries;
        if (!("row" in filed)) {
          missed = filed.declined;
          break;
        }
        const settled = await waitFor(() => {
          const row = devteam.rows().find((r) => r.id === filed.row.id);
          const notice = row === undefined ? undefined : noticeOf(row, "errored");
          return row?.status === "failed" && notice?.takenBy !== undefined ? { row, notice } : undefined;
        }, 4 * 60_000);
        if (settled === undefined) {
          missed = `task ${filed.row.id} never ended errored with its notice taken`;
          continue;
        }
        const here = site === "take" ? settled.notice.takenBy === filed.requestId && settled.notice.landedDuring === filed.requestId : settled.notice.takenBy !== filed.requestId;
        if (here) reached = { row: settled.row, requestId: filed.requestId };
        else missed = `task ${filed.row.id}: notice taken by ${settled.notice.takenBy}, landed during ${settled.notice.landedDuring ?? "no request"}; the line's request was ${filed.requestId}`;
      }
      if (!check(`${site}-reached`, reached !== undefined, `no try reached the ${site} site in ${used} of ${FILE_TRIES}: ${missed}`)) continue;
      // Settling is not the report: the intake runs after the take, so wait for its row before counting.
      await waitFor(() => (occurrencesOf(devteam.reports(), reached!.row.id) > 0 ? true : undefined), 30_000);
      const n = occurrencesOf(devteam.reports(), reached!.row.id);
      if (check("one-report", n === 1, `${site}: the Error Reporter holds ${n} occurrences of task ${reached!.row.id}'s failure, not 1`)) {
        evidence(`${site}: one report occurrence for ${reached!.row.id} (${used} ${used === 1 ? "try" : "tries"})`);
      }
    }
  })
  .leg("c", "a user's line to the EM is a marked turn: its links stamped, its ending taken in its own request", async ({ lab, check, over, evidence, say }) => {
    const devteam = await lab();
    const link = `https://github.com/acme/storefront/pull/${10_000 + Math.floor(Math.random() * 89_999)}`;
    const filed = await fileFromLine(devteam, line(`Round the checkout tax to cents, as reviewed in ${link} (issue slug checkout-tax).`));
    if (!("row" in filed)) {
      over("c · rows the EM filed", [], {});
      say(`c: ${filed.declined}`);
      return;
    }
    const links = (filed.row.metadata?.operatorLinks ?? []) as string[];
    if (check("links-stamped", links.includes(link), `task ${filed.row.id}'s stamp carries ${JSON.stringify(links)}, not ${link}`)) evidence(`row ${filed.row.id} carries ${link} (filed in ${filed.tries} ${filed.tries === 1 ? "try" : "tries"})`);
    if (ON_BASE) return;

    const settled = await waitFor(() => {
      const row = devteam.rows().find((r) => r.id === filed.row.id);
      const notice = row === undefined ? undefined : noticeOf(row, "completed");
      return row?.status === "done" && notice?.takenBy !== undefined ? { row, notice } : undefined;
    }, 4 * 60_000);
    // The claim is about an ending owed while the line's request runs: one that landed after it says nothing.
    const landed = over("endings that landed while the line's request ran", settled?.notice.landedDuring === filed.requestId ? [settled] : []);
    if (landed.length === 0) return;
    const items = devteam.items(filed.requestId);
    const said = items.some((i) => i.type === "message" && i.data.role === "assistant" && JSON.stringify(i.data.content ?? "").includes(filed.row.id) && /completed/.test(JSON.stringify(i.data.content ?? "")));
    // The getTask read the answer again hands the model is kept in request state, never stored as an item.
    const reads = (devteam.requestState(filed.requestId).taskEndingReads ?? []) as Array<{ taskId?: string; result?: { task?: { status?: string } } }>;
    const read = reads.some((r) => r.taskId === filed.row.id && r.result?.task?.status === "done");
    const taken = settled!.notice.takenBy === filed.requestId;
    if (check("ending-taken", taken && said && read, `notice taken by ${settled!.notice.takenBy} (the line's request is ${filed.requestId}); its line in that request: ${said}; its getTask read in that request's state: ${read}`)) {
      evidence(`the line's request ${filed.requestId} took ${filed.row.id}'s ending: its line is in its items and its getTask read in its state`);
    }
  })
  .leg("rerun", "each child's goal re-run on this commit, with its controls", ({ check, evidence, leg }) => {
    const run = (child: keyof typeof CHILD_GOALS, control?: string) => childGoal(CHILD_GOALS[child], control === undefined ? {} : { GOAL_CONTROL: control });
    const green = run("lifecycle");
    if (check("lifecycle", green.status === 0, `the lifecycle goal exited ${green.status}`)) evidence("lifecycle goal: PASS");
    for (const control of ["first-fill-only", "report-rethrows"]) {
      const held = run("lifecycle", control);
      if (check(`lifecycle-${control}`, held.status === 0 && held.output.includes("CONTROL HELD"), `lifecycle ${control}: ${held.output.split("\n").find((l) => l.startsWith("CONTROL")) ?? `exit ${held.status}`}`)) evidence(`lifecycle ${control}: held`);
    }
    const memory = leg.memory ?? run("memory");
    if (check("memory", memory.status === 0, `the memory goal exited ${memory.status}`)) evidence("memory goal: PASS");
    const main = run("memory", "main");
    if (check("memory-main", controlHeld(main.status, main.output) && failuresTagged(main.output, "c:listed-once").length > 0, `memory main: ${main.output.split("\n").find((l) => l.startsWith("CONTROL")) ?? `exit ${main.status}`}`)) evidence("memory main: c red on the base");
    evidence("the kit-fills goal is legs b and c");
  })
  .leg("sweep", "the seams, the refusals, the docs and every not-done-if state", ({ root, check, over, evidence }) => {
    // Its imports resolve from where the file sits, so another tree runs its own copy.
    const probesFile = join(root, "goals", "closure-hooks", "probes.mts");
    if (root !== REPO_ROOT) {
      mkdirSync(join(root, "goals", "closure-hooks"), { recursive: true });
      copyFileSync(PROBES, probesFile);
    }
    const probes = spawnSync(join(root, "node_modules", ".bin", "tsx"), [probesFile], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const json = (probes.stdout ?? "").split("\n").find((l) => l.startsWith("__PROBES__"));
    const results = over("probes", json === undefined ? [] : (JSON.parse(json.slice("__PROBES__".length)) as Array<{ name: string; held: boolean; saw: string }>));
    for (const probe of results) check(`probe · ${probe.name}`, probe.held, probe.saw);
    evidence(`${results.filter((p) => p.held).length}/${results.length} probes held`);

    // Each seam from both sides, in the tests the children wrote for it.
    const suites: Array<[string, string[]]> = [
      ["core", ["test/hooks.test.ts", "test/mixin-hooks.test.ts", "test/kit-hook-fills.test.ts", "test/tool-observers-refused.test.ts"]],
      ["engine", ["test/mixin-hooks.test.ts", "test/flowstate/kits.test.ts", "test/request-spend.test.ts"]],
      ["workforce", ["test/workforce-hook-fills.test.ts", "test/agent-answer-points.test.ts", "test/routines-seed.test.ts", "test/answer-again-finished-tasks.test.ts"]],
    ];
    for (const [pkg, files] of suites) {
      // vitest reads a file name as a filter, so a missing file would run whatever else matched.
      const missing = files.filter((file) => !existsSync(join(root, "packages", pkg, file)));
      if (!check(`tests · ${pkg}`, missing.length === 0, `not in this tree: ${missing.join(", ")}`)) continue;
      const ran = spawnSync("pnpm", ["exec", "vitest", "run", ...files], { cwd: join(root, "packages", pkg), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      const tally = `${ran.stdout ?? ""}${ran.stderr ?? ""}`.split("\n").filter((l) => /Tests\s+\d/.test(l)).join(" ").trim();
      if (check(`tests · ${pkg}`, ran.status === 0, `${files.join(", ")}: exit ${ran.status} ${tally}`)) evidence(`${pkg}: ${tally.replace(/\s+/g, " ")}`);
    }

    // The docs the epic's docs line names.
    const doc = (path: string) => {
      try {
        return readFileSync(join(root, path), "utf8");
      } catch {
        return undefined;
      }
    };
    check("docs · hooks.md", doc("docs/architecture/hooks.md") !== undefined, "docs/architecture/hooks.md is missing");
    for (const page of ["mixins.md", "kits.md"]) check(`docs · ${page} links hooks.md`, /\]\([^)]*hooks\.md/.test(doc(`docs/architecture/${page}`) ?? ""), `docs/architecture/${page} has no link to hooks.md`);
    check("docs · seams doc gone", doc("docs/architecture/internal-execution-seams.md") === undefined, "docs/architecture/internal-execution-seams.md still exists");
    const docsLines: Array<[string, string, RegExp]> = [
      ["lifecycle points", "packages/core/CHANGELOG.md", /The epic's story lands with the rest of FIX-3133/],
      ["lifecycle points", ".changeset/hooks-lifecycle-points.md", /^Docs:.*Hooks concept and reference pages/m],
      ["mixin door", ".changeset/a-mixin-preset-fills-a-hook.md", /^Docs:.*hooks page .* gains the answer points and the mixin way to fill/m],
      ["kit door", ".changeset/a-kit-fills-hooks.md", /^Docs:.*hooks/m],
    ];
    for (const [child, path, re] of docsLines) check(`docs · ${child} changeset`, re.test(doc(path) ?? ""), `${path} doesn't carry ${child}'s part of the docs line`);
    evidence("docs: hooks.md linked from mixins.md and kits.md, the seams doc gone, each child's docs line present");
  })
  .run();
