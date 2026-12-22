/**
 * Goal check: two users of one org each own a workstream in one shared
 * project; each reads both workstreams' status and neither can change the
 * other's; each talks to the project through their own coordinator, which
 * hands work only to their own workstreams; a private project is reachable by
 * nobody else, Alice in her second org included (FIX-1793). See goal.md.
 *
 * Shift Manager's DevTeam install, served by its own command over a fresh
 * SQLite store, with two scratch module patches every run carries
 * (`controls/patches.mts`): a bearer for Alice in a second organization, and a
 * registered flow that writes the entries directly. The legs are in
 * `legs.mts`; each DSL leg pulls the next one from it. A control's own patches
 * are the goal DSL's, and reach the served install beside the scratch ones.
 *
 * Run:      pnpm tsx goals/projects/a-shared-project-has-one-owner-per-workstream/run.mts
 * Controls: GOAL_CONTROL=no-owner-rule (legs a, b; must fail b:bobs-write-refused)
 *           GOAL_CONTROL=all-entries-delegate (legs a to c; must fail c:never-to-bobs)
 * Legs:     GOAL_LEGS=a | a,b | a,b,c (default: all; each leg needs the ones before it)
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, RUN_STAMP, assertPatched, keysServing, loadFixture } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";
import { buildShiftManagerPages, SHIFT_MANAGER, startShiftManager } from "../../lib/shift-manager.mts";
import { CONTROLS, describePatches, patchEnv, SCRATCH, SECOND_ORG, type Control } from "./controls/patches.mts";
import { drawInputs, runLegs, type Inputs, type LegResult, type Person } from "./legs.mts";

const PROFILE = join(SHIFT_MANAGER, "teams", "devteam");

/** The model the DevTeam's project coordinator names on its `model:` line. */
function coordinatorModel(): string {
  const file = join(PROFILE, "workforce", "org", "workers", "project-coordinator", "WORKER.md");
  const model = /^model:\s*(\S+)\s*$/m.exec(readFileSync(file, "utf8"))?.[1];
  if (model === undefined) throw new Error(`setup: ${file} names no model`);
  return model;
}

const model = coordinatorModel();

/** A control as the goal DSL declares it: its patches, the one tag it must fail, and the legs it runs. */
const controlSpec = (control: Control) => ({ patches: [...control.patches], mustFail: [control.assertion], legs: [...control.legs] });

await goal("projects › it a shared project has one owner per workstream", { model, issue: "FIX-1793" })
  .control("no-owner-rule", controlSpec(CONTROLS["no-owner-rule"]))
  .control("all-entries-delegate", controlSpec(CONTROLS["all-entries-delegate"]))
  .setup(async ({ scratch, control, say, defer, evidence }) => {
    const keys = keysServing(model);
    if (!keys.some((k) => (process.env[k] ?? "") !== "")) throw new Error(`blocked: no key here serves ${model}; none of ${keys.join(", ")} is set`);
    const host = (await import(pathToFileURL(join(PROFILE, "host.mts")).href)) as { LAB_USERS?: Record<string, { userId: string; bearer: string }> };
    const users = host.LAB_USERS;
    if (users?.owner === undefined || users.member === undefined) throw new Error("setup: the DevTeam host exports no LAB_USERS owner and member");
    const alice: Person = { label: "Alice", ...users.owner };
    const bob: Person = { label: "Bob", ...users.member };
    const alice2: Person = { label: "Alice (second org)", userId: users.owner.userId, bearer: SECOND_ORG.bearer };

    const drawn = drawInputs(loadFixture<Inputs>(import.meta.url, "inputs.json"));
    say(`inputs: private "${drawn.privateProject.id}", shared "${drawn.sharedProject.id}", Alice's "${drawn.aliceWs.id}", Bob's "${drawn.bobWs.id}", Bob's status "${drawn.statusWord}", work word "${drawn.workWord}"`);

    // The pages are only served, never graded: the shipped build when there is one.
    const built = join(SHIFT_MANAGER, "dist-client");
    const pages = existsSync(join(built, "index.html")) ? built : await buildShiftManagerPages(join(scratch, "pages"));

    const patches = Object.values(SCRATCH);
    const mark = join(scratch, `patch-mark-${RUN_STAMP}`);
    rmSync(mark, { force: true });
    say(`scratch patches:\n${describePatches(patches, REPO_ROOT)}`);

    const storeDir = join(scratch, "stores", `${RUN_STAMP}-${control || "plain"}`);
    mkdirSync(storeDir, { recursive: true });
    const store = join(storeDir, "devteam.sqlite");
    const served = await startShiftManager({
      scratch,
      label: `devteam-${control || "plain"}`,
      config: join(PROFILE, "fsdev.config.mts"),
      pages,
      env: { DEVTEAM_STORE: store, ...patchEnv(patches, REPO_ROOT, mark) },
      timeoutMs: 180_000,
    });
    // Teardowns run last-in first-out: the server stops, then every scratch patch must have reached the code it ran.
    defer(() => {
      assertPatched(patches, REPO_ROOT, mark);
      say(`every scratch patch reached its module: ${[...new Set(patches.map((p) => p.module))].join(", ")}`);
    });
    defer(() => rmSync(storeDir, { recursive: true, force: true }));
    defer(() => served.stop());
    say(`DevTeam at ${served.origin}`);
    const legs = runLegs({ origin: served.origin, store, alice, bob, alice2, drawn, say });
    const pulled: string[] = [];
    /** Pull leg `id` from `legs.mts` and record what it found under the leg's tags. */
    const pull = async (id: string, fail: LegContext["fail"]) => {
      if (pulled.length !== ["a", "b", "c"].indexOf(id)) throw new Error(`leg ${id} needs the legs before it`);
      let next: IteratorResult<LegResult, void>;
      try {
        next = await legs.next();
      } catch (error) {
        say(`server log tail:\n${served.log().slice(-3000)}`);
        throw error;
      }
      pulled.push(id);
      if (next.done === true) throw new Error(`legs.mts ended before leg ${id}`);
      for (const note of next.value.notes) say(`${id}: ${note}`);
      for (const failure of next.value.failures) {
        const [tag, ...detail] = failure.split(" — ");
        fail(tag!.replace(`${id}:`, ""), detail.join(" — "));
      }
    };
    evidence(`the DevTeam install, ${model} for the turns; Alice ${alice.userId}, Bob ${bob.userId}, Alice's second org ${SECOND_ORG.orgId}`);
    return { pull };
  })
  .leg("a", "a private project is nobody else's", ({ pull, fail }) => pull("a", fail))
  .leg("b", "one owner per workstream", ({ pull, fail }) => pull("b", fail))
  .leg("c", "each talks to the project through their own coordinator", ({ pull, fail }) => pull("c", fail))
  .run();
