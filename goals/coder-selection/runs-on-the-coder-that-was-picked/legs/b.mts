/**
 * Leg b on the closure's host: a run keeps its coder. The rows built here are
 * the ones a person, a pick and a claimed task meet in: b1 (a run files the
 * next task), b3 (a later pick and a steer, a door line and a retry), b6s (a
 * steer when the live default mode differs), b7 (a new coder is a new task)
 * and b9 (a plan session is only ever continued as a plan run).
 *
 * Every grade reads the run record the manager wrote and the report the
 * scripted harness keeps of what it was handed; never the task's stored input
 * as proof of what ran, and never a filing's answer.
 */
import { boot, hooks, idOf, label, USER_KEY, type Ran } from "../host/host.mts";
import { sleep } from "../../../lib/time.mts";
import type { Leg } from "../rows.mts";

const names = (runs: Ran[]) => runs.map((r) => `${r.harness}/${label(r.model)}`).join(", ") || "nothing";
const until = async (ok: () => boolean, ms = 10_000) => {
  for (const end = Date.now() + ms; !ok() && Date.now() < end; ) await sleep(25);
  return ok();
};

export const legB: Leg = async ({ check, tell, dir, evidence }) => {
  const workers = { a: "harness: alpha\n", b: "harness: beta\n", g: "harness: gamma\n", plain: "" };
  const app = await boot({ dir, workers, commits: true });
  try {
    // ── b1: a run on beta and its second model files a task to a worker whose own harness is gamma. ──
    await app.pick({ harness: "beta", model: "beta-m2" });
    hooks.child = { when: "b1-parent", assignee: "core.g", goal: "b1-child", input: { harness: "gamma" } };
    idOf(await app.run("core.plain", undefined, "b1-parent"), "b1's parent");
    await app.kick();
    const child = (await app.rows()).find((entry) => entry.row.goal === "b1-child")?.row;
    if (child === undefined) check("b1", false, "the parent's run filed its child");
    else {
      await app.ended(child.id);
      const runs = tell.over("b1 · the child's runs", app.ran("b1-child"));
      const [record] = await app.records(child.id);
      check("b1", runs.length === 1 && runs[0]!.harness === "beta" && runs[0]!.model === "beta-m2", `the child runs on the filing run's harness and model, not its worker's gamma or the kit's alpha (ran ${names(runs)})`);
      check("b1", record?.frozenHarness === "beta" && record?.frozenModel === "beta-m2" && record?.frozenPlan === false, `the child's run record freezes beta, beta-m2, plan false (${record?.frozenHarness}, ${label(record?.frozenModel)}, ${record?.frozenPlan})`);
      check("b1", child.assignee === "core.g" && runs.some((r) => r.prompt.includes("You are Coder g.")), `the child stays with the worker it was filed to (${child.assignee})`);
      evidence.push(`b1 child ran ${names(runs)} as core.g`);
    }

    // ── b3 and b6s: a task claimed on alpha's second model, in implement, by a worker whose own harness is beta. ──
    await app.pick({ harness: "alpha", model: "alpha-m2" });
    let open = false;
    hooks.during = async (run) => {
      if (run.prompt.includes("b3-claimed") && run.resume === null) await until(() => open, 15_000);
    };
    const claimed = idOf(await app.file("core.b", { mode: "implement", issue: "ENG-142" }, { goal: "b3-claimed" }), "b3's task");
    await until(() => app.ran("b3-claimed").length === 1);
    const first = app.ran("b3-claimed")[0];
    // The person moves the pick, then steers the task while its first attempt still works.
    await app.pick({ harness: "beta" });
    const steered = await app.act("updateTask_tasks", { id: claimed, message: "b3-steer: also update the changelog" });
    open = true;
    await app.ended(claimed);
    await until(() => app.reports.some((r) => r.prompt.includes("b3-steer")));
    hooks.during = undefined;
    const steer = tell.over("b3 · the steer's runs", app.reports.filter((r) => r.prompt.includes("b3-steer")));
    check("b3", steered?.ok === true && steer.length === 1 && steer[0]!.harness === "alpha" && steer[0]!.model === "alpha-m2" && steer[0]!.resume === first?.session, `a steer after the pick moved runs on the frozen alpha/alpha-m2, in the first attempt's session (ran ${names(steer)}, resumed ${steer[0]?.resume})`);
    const session = (await app.row(claimed))?.run?.sessionId;
    const said = session === undefined ? "no session" : await app.say(session, "b3-door: and the archived rows?");
    const talk = tell.over("b3 · the door line's runs", app.reports.filter((r) => r.prompt.includes("b3-door")));
    check("b3", said === undefined && talk.length === 1 && talk[0]!.harness === "alpha" && talk[0]!.model === "alpha-m2", `a door line runs on the frozen alpha/alpha-m2 (said ${said}, ran ${names(talk)})`);
    await app.release(claimed);
    const retried = app.ran("b3-claimed").at(-1);
    check("b3", app.ran("b3-claimed").length === 2 && retried?.harness === "alpha" && retried.model === "alpha-m2", `a retry runs on the frozen alpha/alpha-m2 (ran ${names(app.ran("b3-claimed"))})`);
    // b6s: the app's default mode is answer, the task froze implement; the steer ran on the first attempt's checkout, in implement.
    const [record] = await app.records(claimed);
    check("b6s", steer.length === 1 && steer[0]!.cwd === first?.cwd && record?.frozenMode === "implement" && String(record?.key).endsWith("/implement"), `a steer runs in the frozen implement mode, on the first attempt's checkout (steer in ${steer[0]?.cwd}, first in ${first?.cwd}, frozen ${record?.frozenMode}, record ${record?.key})`);
    check("b6s", retried !== undefined && retried.prompt.startsWith("mode implement"), `a retry runs implement while the app's default is answer (${retried?.prompt.split(" |")[0]})`);
    evidence.push(`b3 steer ${names(steer)}, door ${names(talk)}, retry ${retried?.harness}/${label(retried?.model)}`);

    // ── b7: a new coder is a new task on a fresh session; the door takes no pick. ──
    await app.pick({ harness: "alpha" });
    const old = idOf(await app.run("core.plain", undefined, "b7-first"), "b7's first task");
    const oldRun = app.ran("b7-first")[0];
    const oldSession = (await app.row(old))?.run?.sessionId;
    const [before] = await app.records(old);
    await app.pick({ harness: "beta" });
    const next = idOf(await app.run("core.plain", undefined, "b7-second"), "b7's second task");
    const nextRuns = tell.over("b7 · the new task's runs", app.ran("b7-second"));
    const [after] = await app.records(old);
    check("b7", next !== old && nextRuns.length === 1 && nextRuns[0]!.harness === "beta" && nextRuns[0]!.resume === null && (await app.row(next))?.run?.sessionId !== oldSession, `after a new pick, the next request is a new task on beta in a fresh session (ran ${names(nextRuns)}, resumed ${nextRuns[0]?.resume})`);
    check("b7", JSON.stringify(after) === JSON.stringify(before), "the first task's run record is unchanged");
    const pushed = oldSession === undefined ? "no session" : await app.say(oldSession, "b7-door: now the API docs", { fields: { codeWith: { harness: "beta" } } });
    const door = tell.over("b7 · the door line's runs", app.reports.filter((r) => r.prompt.includes("b7-door")));
    const held = oldSession === undefined ? undefined : ((await app.stores.session.get(oldSession)) as { state?: Record<string, unknown> } | null)?.state?.codeWith;
    check("b7", door.every((r) => r.harness === "alpha" && r.resume === oldRun?.session) && held === undefined, `a door line sent with a pick stays on alpha and its own session, and stores no pick (said ${pushed}, ran ${names(door)}, resumed ${door.map((r) => r.resume).join(",")}, stored ${JSON.stringify(held)})`);
    evidence.push(`b7 new task ${names(nextRuns)} fresh; door ${names(door)}`);

    // ── b9: a session a plan run opened is continued only as a plan run. ──
    await app.pick({ harness: "planner" });
    const plan = idOf(await app.run("core.plain", undefined, "b9-plan"), "b9's plan task");
    const planRun = app.ran("b9-plan")[0];
    // The stored task is rewritten to name a coder that writes; its run record still holds the plan run it froze.
    await app.pick({ harness: "alpha" });
    await app.release(plan, (stored) => ({ ...stored, input: { ...stored.input, harness: "alpha", plan: false } }));
    const againRuns = tell.over("b9 · the plan task's runs", app.ran("b9-plan"));
    // A scripted harness numbers its own sessions, so a session is told by the task it belongs to, never by its id alone.
    const resumed = againRuns.filter((r) => r !== planRun);
    check("b9", againRuns.length === 2 && resumed.every((r) => r.harness === "planner" && r.access === "read-only" && r.resume === planRun?.session), `every run that continues the plan session is a plan run on planner (continued by ${resumed.map((r) => `${r.harness}/${r.access}, resuming ${r.resume}`).join(", ") || "nothing"})`);
    // The mismatch itself, seeded: the plan task's run record, its session sP included, is written under the
    // key of a held task on alpha, as a record keyed by anything but its own task would leave it. The alpha
    // task's claim, and a line through its door, must each start or keep alpha's own session, never sP.
    const [planRecord] = await app.records(plan);
    const edit = idOf(await app.file("core.a", undefined, { goal: "b9-edit", held: true }), "b9's edit task");
    if (planRecord === undefined || typeof planRecord.sessionId !== "string") check("b9", false, `the plan task's run record holds its session (${JSON.stringify(planRecord)?.slice(0, 200)})`);
    else {
      const segment = [plan, plan.replace(/_/g, "-")].find((id) => planRecord.key.includes(id))!;
      const { key: _key, ...seeded } = planRecord;
      await app.stores.resourceState.set("user", USER_KEY, planRecord.key.replace(segment, edit.replace(/_/g, segment === plan ? "_" : "-")), seeded as never, "any");
      await app.release(edit);
      const editRuns = tell.over("b9 · the seeded edit task's runs", app.ran("b9-edit"));
      const editSession = (await app.row(edit))?.run?.sessionId;
      check("b9", editRuns.length === 1 && editRuns[0]!.harness === "alpha" && editRuns[0]!.access !== "read-only" && editRuns[0]!.resume === null, `a task on alpha whose run key holds the plan session sP starts a fresh session, not sP (ran ${names(editRuns)}, resumed ${editRuns[0]?.resume}; sP is ${planRecord.sessionId})`);
      const said = editSession === undefined ? "no session" : await app.say(editSession, "b9-door: and the tests?");
      const door = tell.over("b9 · the edit task's door line", app.reports.filter((r) => r.prompt.includes("b9-door")));
      check("b9", said === undefined && door.length === 1 && door[0]!.harness === "alpha" && door[0]!.resume === editRuns[0]?.session && door[0]!.resume !== null, `a door line on the alpha task continues alpha's own session, not sP (said ${said}, ran ${names(door)}, resumed ${door[0]?.resume})`);
    }
    evidence.push(`b9 plan session continued by ${resumed.map((r) => `${r.harness}/${r.access}`).join(", ")}; seeded alpha task ran ${names(app.ran("b9-edit"))} resuming ${app.ran("b9-edit")[0]?.resume}`);
  } finally {
    hooks.during = undefined;
    hooks.child = undefined;
    await app.state.dispose();
  }
};
