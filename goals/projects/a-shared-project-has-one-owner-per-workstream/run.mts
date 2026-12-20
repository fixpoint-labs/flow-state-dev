/**
 * Goal check: two users of one org each own a workstream in one shared
 * project; each reads both workstreams' status and neither can change the
 * other's; each talks to the project through their own coordinator, which
 * hands work only to their own workstreams; a private project is reachable by
 * nobody else, Alice in her second org included (FIX-1793). See goal.md.
 *
 * Shift Manager's DevTeam install, served by its own command over a fresh
 * SQLite store, with two scratch module patches (`controls/patches.mts`): a
 * bearer for Alice in a second organization, and a registered flow that
 * writes the entries directly. The legs are in `legs.mts`.
 *
 * Built on the goal DSL. The legs share one served install and run as one pass
 * (`runLegs`: each needs the ones before it), so setup serves and runs them,
 * and each declared leg records what its pass found under its own tags. The
 * controls are switches this file reads, not DSL patches: the served process
 * must carry the two scratch patches on every run, so this file hands it the
 * control's patches beside them and checks every one reached its module.
 *
 * Run:      pnpm tsx goals/projects/a-shared-project-has-one-owner-per-workstream/run.mts
 * Controls: GOAL_CONTROL=no-owner-rule (legs a, b; must fail b:bobs-write-refused)
 *           GOAL_CONTROL=all-entries-delegate (legs a to c; must fail c:never-to-bobs)
 * Legs:     GOAL_LEGS=a | a,b | a,b,c (default: all; each leg needs the ones before it)
 * `--list` prints the legs and the tags each control must turn red.
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, RUN_STAMP, assertPatched, keysServing, loadFixture } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { buildShiftManagerPages, SHIFT_MANAGER, startShiftManager } from "../../lib/shift-manager.mts";
import { CONTROLS, describePatches, patchEnv, patchesFor, SECOND_ORG, type Control } from "./controls/patches.mts";
import { drawInputs, runLegs, type Inputs, type LegResult, type Person } from "./legs.mts";

const ALL_LEGS = ["a", "b", "c"] as const;

const PROFILE = join(SHIFT_MANAGER, "teams", "devteam");

/** The model the DevTeam's project coordinator names on its `model:` line. */
function coordinatorModel(): string {
  const file = join(PROFILE, "workforce", "org", "workers", "project-coordinator", "WORKER.md");
  const model = /^model:\s*(\S+)\s*$/m.exec(readFileSync(file, "utf8"))?.[1];
  if (model === undefined) throw new Error(`setup: ${file} names no model`);
  return model;
}

/** The legs this run serves: `GOAL_LEGS`, else the control's, else all; each needs the ones before it. */
function legsOf(control: Control | undefined): Set<string> {
  const legs = new Set((process.env.GOAL_LEGS ?? (control === undefined ? ALL_LEGS.join(",") : control.legs.join(","))).split(",").map((s) => s.trim()).filter(Boolean));
  for (const [i, l] of ALL_LEGS.entries()) if (legs.has(l) && ALL_LEGS.slice(0, i).some((x) => !legs.has(x))) throw new Error(`leg ${l} needs the legs before it`);
  return legs;
}

/** Leg `id`'s pass, as `runLegs` found it: each `<id>:<tag> — <detail>` failure recorded under its tag. */
function record(id: string, results: Record<string, LegResult>, say: (line: string) => void, fail: (tag: string, detail: string) => void): void {
  const r = results[id];
  if (r === undefined) return;
  for (const note of r.notes) say(`${id}: ${note}`);
  for (const failure of r.failures) {
    const [tag, ...detail] = failure.split(" — ");
    fail(tag!.slice(`${id}:`.length), detail.join(" — "));
  }
}

const control = (name: string) => ({ mustFail: [CONTROLS[name as keyof typeof CONTROLS].assertion], legs: [...CONTROLS[name as keyof typeof CONTROLS].legs] });

await goal("projects › a shared project has one owner per workstream", { model: coordinatorModel(), issue: "FIX-1793" })
  // The engine's owner-writes check never refuses.
  .control("no-owner-rule", control("no-owner-rule"))
  // A project coordinator takes every open entry in its project as a delegate.
  .control("all-entries-delegate", control("all-entries-delegate"))
  .setup(async ({ scratch, say, defer, control: controlName }) => {
    const control: Control | undefined = controlName === "" ? undefined : CONTROLS[controlName as keyof typeof CONTROLS];
    const legs = legsOf(control);
    const model = coordinatorModel();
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

    const patches = patchesFor(control);
    const mark = join(scratch, `patch-mark-${RUN_STAMP}`);
    rmSync(mark, { force: true });
    say(`legs ${[...legs].join(", ")}${control === undefined ? "" : `; control ${control.name}: ${control.does}`}; patches:\n${describePatches(patches, REPO_ROOT)}`);

    const storeDir = join(scratch, "stores", `${RUN_STAMP}-${control?.name ?? "plain"}`);
    mkdirSync(storeDir, { recursive: true });
    const store = join(storeDir, "devteam.sqlite");
    const served = await startShiftManager({
      scratch,
      label: `devteam-${control?.name ?? "plain"}`,
      config: join(PROFILE, "fsdev.config.mts"),
      pages,
      env: { DEVTEAM_STORE: store, ...patchEnv(patches, REPO_ROOT, mark) },
      timeoutMs: 180_000,
    });
    defer(() => rmSync(storeDir, { recursive: true, force: true }));
    defer(() => served.stop());
    let results: Record<string, LegResult>;
    try {
      say(`DevTeam at ${served.origin}`);
      results = await runLegs({ origin: served.origin, store, alice, bob, alice2, drawn, legs, say });
    } catch (error) {
      say(`server log tail:\n${served.log().slice(-3000)}`);
      throw error;
    }
    await served.stop();
    // Every patch reached the code the install ran, or this run shows nothing.
    assertPatched(patches, REPO_ROOT, mark);
    say(`every patch reached its module: ${[...new Set(patches.map((p) => p.module))].join(", ")}`);
    return {
      results,
      ran: `legs ${[...legs].join(", ")} on the DevTeam install, ${model} for the turns; Alice ${alice.userId}, Bob ${bob.userId}, Alice's second org ${SECOND_ORG.orgId}`,
    };
  })
  .leg("a", "a private project is nobody else's; a shared one is both users'", ({ results, ran, say, fail, evidence }) => {
    record("a", results, say, fail);
    evidence(ran);
  })
  .leg("b", "each owns their workstream: both read both, neither writes the other's", ({ results, say, fail }) => record("b", results, say, fail))
  .leg("c", "each coordinator reads both workstreams and hands work only to its own user's", ({ results, say, fail }) => record("c", results, say, fail))
  .run();
