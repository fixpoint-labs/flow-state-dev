/**
 * Leg b on the closure's host: a run keeps what it started with. b6s: a steer,
 * and a retry, of a task claimed in a mode that isn't the app's default. b9: a
 * plan session is only ever continued as a plan run.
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
  const workers = { a: "harness: alpha\n", p: "harness: planner\n" };
  const app = await boot({ dir, workers, commits: true });
  try {
    // ── b6s: a task claimed in implement, steered while its first attempt works, then claimed again. ──
    let open = false;
    hooks.during = async (run) => {
      if (run.prompt.includes("b6s-claimed") && run.resume === null) await until(() => open, 15_000);
    };
    const claimed = idOf(await app.file("core.a", { mode: "implement", issue: "ENG-142" }, { goal: "b6s-claimed" }), "b6s's task");
    await until(() => app.ran("b6s-claimed").length === 1);
    const first = app.ran("b6s-claimed")[0];
    const steered = await app.act("updateTask_tasks", { id: claimed, message: "b6s-steer: also update the changelog" });
    open = true;
    await app.ended(claimed);
    await until(() => app.reports.some((r) => r.prompt.includes("b6s-steer")));
    hooks.during = undefined;
    const steer = tell.over("b6s · the steer's runs", app.reports.filter((r) => r.prompt.includes("b6s-steer")));
    await app.release(claimed);
    const retried = app.ran("b6s-claimed").at(-1);
    const [record] = await app.records(claimed);
    check("b6s", steered?.ok === true && steer.length === 1 && steer[0]!.cwd === first?.cwd && steer[0]!.resume === first?.session && record?.frozenMode === "implement" && String(record?.key).endsWith("/implement"), `a steer runs in the frozen implement mode, on the first attempt's checkout and session (steer in ${steer[0]?.cwd}, first in ${first?.cwd}, resumed ${steer[0]?.resume}, frozen ${record?.frozenMode}, record ${record?.key})`);
    check("b6s", app.ran("b6s-claimed").length === 2 && retried?.prompt.startsWith("mode implement") === true, `a retry runs implement while the app's default is answer (${retried?.prompt.split(" |")[0]})`);
    evidence.push(`b6s steer ${names(steer)}, retry ${retried?.prompt.split(" |")[0]}`);

    // ── b9: a session a plan run opened is continued only as a plan run. ──
    const plan = idOf(await app.run("core.p", undefined, "b9-plan"), "b9's plan task");
    const planRun = app.ran("b9-plan")[0];
    // The stored task is rewritten to a coder that writes; its run record still holds the plan run it froze.
    await app.release(plan, (stored) => ({ ...stored, assignee: "core.a" }));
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
    await app.state.dispose();
  }
};
