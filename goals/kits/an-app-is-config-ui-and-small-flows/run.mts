/**
 * Goal check, the closure of epic FIX-2618: an app on workforce is
 * configuration, UI and small flows. On one commit:
 *
 *   b  Workstation's host on the workforce and harnesses kits (`b:installs`, `b:folder`, `b:one-home`)
 *   w  every client write to a user or org resource is a request in a flow
 *      (`w:routes`, `w:no-runby`, `w:recorded`), on a small host that serves the goal's probe flow
 *   seam a pin through the default write flow reaches a view in another flow within 1 s
 *   j5 one hook: the retired read names stay gone, and a view calls no model
 *
 * `GOAL_LEGS=b,w,seam,j5` (the default) picks legs.
 *
 * Controls (`GOAL_CONTROL=<name>`, same command), each must FAIL what it names:
 *   - `blind-recorder`: the view route answers the seam's `pinsSeen` view with no topics, so no
 *     change reaches its watcher. FAILS `seam:pin-reaches-view`.
 *   - `direct-write`: the content routes write a user or org collection instead
 *     of answering 501. FAILS `w:routes` and `w:recorded`.
 *   - `direct-write-busy`: `direct-write`, made while a request of the user's is running.
 *     FAILS `w:recorded`, which a match by time alone would pass.
 *   - `skip-unknown`: the kits' claim pass reports nothing unclaimed. FAILS `b:folder`.
 *
 * Run: cd goals && pnpm tsx kits/an-app-is-config-ui-and-small-flows/run.mts
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@flow-state-dev/client";
import { assertPatched, describePatches, goalTmpDir, modulePatchEnv, REPO_ROOT, runGoal, type ModulePatch, type Tell } from "../../lib/index.mts";
import { serveLab } from "../../lib/lab-server.mts";
import { legB } from "./leg-b.mts";
import { pinSeam, probeWrites, recordedWrites } from "./leg-w.mts";
import { BUSY_ACTION, MODEL_VIEWS, PROBE_FLOW, PROBE_ORG, PROBE_USER } from "./probe-flow.mts";
import { storeAt, watchVersions } from "./store.mts";

const CONTROL = process.env.GOAL_CONTROL ?? "";
const LEGS = new Set((process.env.GOAL_LEGS ?? "b,w,seam,j5").split(",").map((s) => s.trim()));
const PROBE_CONFIG = fileURLToPath(new URL("./probe.config.mts", import.meta.url));

const VIEW_ROUTES = "packages/engine/src/routes/view-routes.ts";
const RESOURCE_ROUTES = "packages/engine/src/routes/resource-routes.ts";
const KITS = "packages/engine/src/flowstate/kits.ts";
/** Each runtime control's patch to the engine the app loads; nothing is written to the checkout. */
const PATCHES: Record<string, ModulePatch[]> = {
  "blind-recorder": [{ module: VIEW_ROUTES, from: String.raw`topics: answer\.topics,`, to: 'topics: route.viewName === "pinsSeen" ? [] : answer.topics,' }],
  // The content routes stop refusing user and org scope, and a create stores its entry in the
  // caller's user cell (in the probe host's org), as a route that wrote by scope would: no flow, no request.
  "direct-write": [
    { module: RESOURCE_ROUTES, from: String.raw`if \(scope !== "session"\) \{`, to: 'if (scope !== "session" && false) {' },
    {
      module: RESOURCE_ROUTES,
      from: String.raw`sessionStorageScope\(session, scopeId\),\s*scopeId,\s*storageKey,\s*initialState,`,
      to: '"user",\n    `${session.userId}:~org:' + PROBE_ORG + '`,\n    storageKey,\n    initialState,',
    },
  ],
  "skip-unknown": [{ module: KITS, from: String.raw`await opened\.unclaimed\(\)`, to: "await opened.unclaimed().then(() => [])" }],
};
// The same direct write, while another request of the user's runs: a match by time alone passes it.
PATCHES["direct-write-busy"] = PATCHES["direct-write"]!;
const KNOWN = ["", ...Object.keys(PATCHES)];
if (!KNOWN.includes(CONTROL)) throw new Error(`setup: unknown GOAL_CONTROL "${CONTROL}"; known: ${KNOWN.filter(Boolean).join(", ")}`);
const scratch = goalTmpDir("closure-an-app-is-config");
const MARK = join(scratch, "patched.txt");
const patchEnv = PATCHES[CONTROL] === undefined ? {} : modulePatchEnv(PATCHES[CONTROL]!, REPO_ROOT, MARK);
if (PATCHES[CONTROL] !== undefined) console.error(`control ${CONTROL}:\n${describePatches(PATCHES[CONTROL]!, REPO_ROOT)}`);

/** The glossary's vocabulary sweep, which reads its `check: "sweep"` retirements (`flow-reads`, `scope-derived`). */
const SWEEP = "goals/vocabulary/one-word-per-thing/sweep.mjs";

/** j5: the retired read names, planted, fail the glossary's sweep; each scope's model-calling view is refused. */
async function journeyFive(origin: string, user: string, failures: string[], notes: string[], tell: Tell): Promise<void> {
  const clean = spawnSync("node", [SWEEP], { cwd: REPO_ROOT, encoding: "utf8" });
  if (clean.status !== 0) failures.push(`j5:one-hook: the vocabulary sweep fails on the clean tree: ${clean.stdout.slice(-300)}`);
  // A tracked file, so the check reads it; put back after.
  const planted = join(REPO_ROOT, "packages/core/src/index.ts");
  const before = readFileSync(planted, "utf8");
  writeFileSync(planted, `${before}\nexport type ClosurePlant = { reads: ReadConfig };\n`);
  let red: ReturnType<typeof spawnSync>;
  try {
    red = spawnSync("node", [SWEEP], { cwd: REPO_ROOT, encoding: "utf8" });
  } finally {
    writeFileSync(planted, before);
  }
  if (red.status === 0 || !/"flow-reads":[1-9]/.test(`${red.stdout}${red.stderr}`)) failures.push("j5:one-hook: a planted `reads: ReadConfig` passed the glossary's vocabulary sweep");
  else notes.push("j5:one-hook: the sweep passed the tree and failed the planted ReadConfig (flow-reads 1)");
  const fsd = createClient({ userId: user, baseUrl: origin });
  const sessionId = (await fsd.flow(PROBE_FLOW).createSession()).id;
  const answers = tell.over("j5:no-model · model-calling views", await Promise.all(
    (Object.entries(MODEL_VIEWS) as [string, string][]).map(async ([scope, view]) => {
      const res = await fetch(`${origin}/api/flows/${PROBE_FLOW}/${scope === "session" ? `${encodeURIComponent(sessionId)}/` : ""}views/${view}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input: {} }) });
      return { scope, status: res.status, body: await res.json().catch(() => ({})) };
    }),
  ));
  for (const a of answers) if (a.status !== 422 || a.body.error !== "view_model_call") failures.push(`j5:no-model: a model call in a ${a.scope}-scope view answered ${a.status} ${JSON.stringify(a.body).slice(0, 160)}`);
  notes.push(`j5:no-model: ${answers.map((a) => `${a.scope} ${a.status} ${a.body.error ?? ""}`).join(", ")}`);
}

await runGoal(async (failures, tell) => {
  const notes: string[] = [];
  // What each leg saw, printed however the run ends: a throw keeps the notes before it.
  process.on("exit", () => console.error(`notes:\n  ${notes.join("\n  ")}`));
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  notes.push(`commit ${commit}${CONTROL === "" ? "" : `, control ${CONTROL}`}`);

  // ── leg b
  if (LEGS.has("b")) await legB(failures, notes, tell, patchEnv, new Set(CONTROL === "skip-unknown" ? ["b:folder"] : ["b:installs", "b:folder", "b:one-home"]));
  if (CONTROL === "skip-unknown") return { failures, evidence: notes.join(" · ") };

  if (["w", "seam", "j5"].some((leg) => LEGS.has(leg))) {
    const file = join(scratch, "probe.sqlite");
    const served = await serveLab({ scratch, label: "probe", config: PROBE_CONFIG, env: { CLOSURE_PROBE_STORE: file, ...patchEnv } });
    try {
      const store = storeAt(file);
      const watch = watchVersions(store);
      const from = Date.now();
      try {
        if (LEGS.has("w")) {
          if (CONTROL === "direct-write-busy") {
            // Another request of the user's runs while the probes write.
            const probe = createClient({ userId: PROBE_USER, baseUrl: served.origin }).flow(PROBE_FLOW);
            await probe.send(BUSY_ACTION, { ms: 5_000 }, { sessionId: (await probe.createSession()).id });
            await new Promise((r) => setTimeout(r, 300));
          }
          await probeWrites(served.origin, PROBE_USER, store, failures, notes, tell);
        }
        // w:recorded grades the pins' writes too: the probes are refused, so without them no write is left to match.
        if (LEGS.has("seam") || LEGS.has("w")) await pinSeam(served.origin, PROBE_USER, failures, notes, tell);
        await new Promise((r) => setTimeout(r, 1_000));
      } finally {
        watch.stop();
      }
      if (LEGS.has("w")) notes.push(`w:recorded: ${recordedWrites(watch.versions, watch.gaps, store, PROBE_USER, from, failures, tell)}`);
      if (LEGS.has("j5")) await journeyFive(served.origin, PROBE_USER, failures, notes, tell);
    } finally {
      await served.stop();
    }
  }
  if (PATCHES[CONTROL] !== undefined) assertPatched(PATCHES[CONTROL]!, REPO_ROOT, MARK);
  return { failures, evidence: notes.join(" · ") };
});
