/**
 * Leg d on the closure's host: only the server picks, and a refusal has a
 * name. The rows built here are d1 (a filer can't choose its coder or switch
 * plan off, in its tool args or its request's metadata), d2 (a locked worker),
 * d3 (a model whose catalog failed), d4 (plan and harness must agree), d6 (a
 * filer's `doneWhen` and `workspace` reach no run), d8 (no conversation behind
 * a filing), d9 (no pick) and d10 (settings stored with no stamp).
 *
 * A refusal is graded on what was stored and what ran. Its code is read too,
 * since the code is what a filer is told; its wording is not.
 */
import { boot, hooks, idOf, label, USER, type App, type Ran } from "../host/host.mts";
import { sleep } from "../../../lib/time.mts";
import type { Leg } from "../rows.mts";

const names = (runs: Ran[]) => runs.map((r) => `${r.harness}/${label(r.model)}/${r.access ?? "no access"}`).join(", ") || "nothing";
/** A stored row as a build before the filing check left it: no stamp. */
const unstamped = (row: Record<string, any>, input: Record<string, unknown>) => {
  const metadata = Object.fromEntries(Object.entries(row.metadata ?? {}).filter(([, value]) => !(typeof value === "object" && value !== null && "declaration" in value)));
  return { ...row, metadata, input };
};
/** Whether `goal`'s one run was a plan run on planner: the report, and the record it froze. */
const planRun = async (app: App, id: string, goal: string) => {
  const runs = app.ran(goal);
  const [record] = await app.records(id);
  return { ok: runs.length === 1 && runs[0]!.harness === "planner" && runs[0]!.access === "read-only" && record?.frozenHarness === "planner" && record?.frozenPlan === true, said: `ran ${names(runs)}, froze ${record?.frozenHarness}/plan ${record?.frozenPlan}` };
};

/**
 * A model's filing: the delegate `core.helper`'s model files `goal` to `assignee` from its own turn, a tool call below its generator;
 * what it was handed back is the tool's answer. Answers that answer, and how many rows `goal` left on the conversation's board.
 */
const modelFiles = async (app: App, assignee: string, goal: string) => {
  hooks.modelSaw = undefined;
  hooks.modelFiles = { when: `${goal}-ask`, assignee, goal };
  const asked = idOf(await app.file("core.helper", undefined, { goal: `${goal}-ask: file ${goal}` }), `the helper's task for ${goal}`);
  await app.ended(asked);
  hooks.modelFiles = undefined;
  await sleep(200);
  return { saw: (hooks.modelSaw ?? "").replace(/\\+"/g, "\"").match(/harness_locked: worker "[^"]+" always runs with harness \w+; this task asked for \w+\./)?.[0] ?? "no refusal by name in what the model was handed", rows: (await app.rows()).filter((entry) => entry.row.goal === goal).length };
};

export const legD: Leg = async ({ check, tell, dir, evidence }) => {
  const workers = {
    a: "harness: alpha\n",
    b: "harness: beta\n",
    plain: "",
    lockedb: "harness: beta\nlock:\n  harness: beta\n",
    planonly: "harness: planner\nlock:\n  harness: planner\n  plan: true\n",
    m2only: "lock:\n  model: alpha-m2\n",
  };
  const args = { harness: "alpha", plan: false };
  const metadata = { harness: "alpha", model: "alpha-m2", plan: false, codeWith: { harness: "alpha" } };
  const app = await boot({ dir, workers, helper: true, commits: true });
  try {
    // ── d9: no pick, outside any coding run. ──
    {
      const filed = idOf(await app.run("core.b", undefined, "d9-nopick"), "d9's filing");
      const runs = tell.over("d9 · the no-pick task's runs", app.ran("d9-nopick"));
      const [record] = await app.records(filed);
      check("d9", runs.length === 1 && runs[0]!.harness === "alpha" && runs[0]!.model === "alpha-m1" && runs[0]!.prompt.includes("You are Coder b.") && record?.frozenPlan === false, `a no-pick filing lands on worker b and runs the kit's alpha on its default model, plan false (ran ${names(runs)}, plan ${record?.frozenPlan})`);
      // A user's own assignment to a worker locked to beta is the pick: it runs on beta, and nothing is refused.
      const assigned = await app.run("core.lockedb", undefined, "d9-locked");
      const lockedRuns = tell.over("d9 · the assignment's runs", app.ran("d9-locked"));
      const [lockedRecord] = assigned.ok ? await app.records(assigned.taskId) : [];
      check("d9", assigned.ok && lockedRuns.length === 1 && lockedRuns[0]!.harness === "beta" && lockedRuns[0]!.model === "beta-m1" && lockedRecord?.frozenHarness === "beta" && lockedRecord?.frozenPlan === false, `a user's assignment to the worker locked to beta runs on beta's default model, and the run freezes beta (ran ${names(lockedRuns)}, froze ${lockedRecord?.frozenHarness})`);
      // A model's filing for it is not a pick: it takes the server's default, which the lock refuses by name, and nothing is filed.
      const refused = await modelFiles(app, "core.lockedb", "d9-model");
      check("d9", refused.saw === 'harness_locked: worker "core.lockedb" always runs with harness beta; this task asked for alpha.' && refused.rows === 0 && app.ran("d9-model").length === 0, `a model's filing for the same worker is refused naming both harnesses, and nothing is filed or run (${refused.saw}; ${refused.rows} row(s))`);
    }

    // ── d1: the turn's pick is the plan harness; the filer names a coder that writes, every way it can. ──
    await app.pick({ harness: "planner" });
    {
      const filed = idOf(await app.run("core.plain", args, "d1-args", { metadata, on: { metadata } }), "d1's filing");
      const ran = await planRun(app, filed, "d1-args");
      check("d1", ran.ok, `a filing whose tool args and metadata name a coder that writes, and plan false, is a plan run on the pick (${ran.said})`);
      const stored = (await app.row(filed))?.input ?? {};
      check("d1", stored.harness === "planner" && stored.plan === true && stored.model === undefined, `the stored task holds the pick's settings, plan included, and none of the filer's (stored ${JSON.stringify(stored)})`);
      const held = idOf(await app.file("core.plain", undefined, { goal: "d1-updated", held: true }), "d1's held task");
      await app.act("updateTask_tasks", { id: held, input: { plan: false } });
      await app.act("updateTask_tasks", { id: held, input: {} });
      await app.release(held);
      const updated = await planRun(app, held, "d1-updated");
      check("d1", updated.ok, `an update that flips the plan setting, then clears it, leaves a plan run (${updated.said})`);
      evidence.push(`d1 under a planner pick: ${ran.said}; stored ${JSON.stringify(stored)}`);
    }

    // ── d2: a worker locked to the plan harness and plan mode. ──
    {
      const fits = await app.run("core.planonly", undefined, "d2-fits");
      check("d2", fits.ok && app.ran("d2-fits").some((r) => r.harness === "planner" && r.access === "read-only"), `with the plan harness picked, a filing to a worker locked to it and to plan is taken, and runs as a plan run (${JSON.stringify(fits)}, ran ${names(app.ran("d2-fits"))})`);
      await app.pick({ harness: "alpha" });
      // With alpha picked, a user's assignment to it is the pick and beats alpha; a model's filing is refused naming both.
      const assigned = await app.run("core.planonly", undefined, "d2-assigned");
      check("d2", assigned.ok && app.ran("d2-assigned").length === 1 && app.ran("d2-assigned")[0]!.harness === "planner" && app.ran("d2-assigned")[0]!.access === "read-only", `with alpha picked, a user's assignment to the worker locked to the plan harness runs there as a plan run, over the pick (${JSON.stringify(assigned)}, ran ${names(app.ran("d2-assigned"))})`);
      const refused = await modelFiles(app, "core.planonly", "d2-refused");
      check("d2", refused.saw === 'harness_locked: worker "core.planonly" always runs with harness planner; this task asked for alpha.' && refused.rows === 0 && app.ran("d2-refused").length === 0, `with alpha picked, a model's filing to that worker is refused naming both, and nothing is filed or run (${refused.saw}; ${refused.rows} row(s))`);
      const held = idOf(await app.file("core.a", undefined, { goal: "d2-held-move", held: true }), "d2's held task for alpha");
      const onto = await app.act("updateTask_tasks", { id: held, assignee: "core.planonly" });
      check("d2", onto?.ok === false && /harness_locked/.test(String(onto.error)) && /planner/.test(String(onto.error)) && /alpha/.test(String(onto.error)) && (await app.row(held))?.assignee === "core.a" && app.ran("d2-held-move").length === 0, `a held task for alpha moved onto that worker by updateTask is refused naming both, and stays (${JSON.stringify(onto)})`);
      const moved = idOf(await app.file("core.a", undefined, { goal: "d2-moved", held: true }), "d2's held task");
      const atClaim = await app.release(moved, (stored) => ({ ...stored, assignee: "core.planonly" }));
      check("d2", atClaim?.status !== "completed" && /harness_locked/.test(atClaim?.error ?? "") && app.ran("d2-moved").length === 0, `a stored task that reaches the locked worker is refused at claim, and nothing runs (${atClaim?.status}: ${atClaim?.error})`);
      const model = await app.file("core.m2only", undefined, { goal: "d2-model" });
      check("d2", !model.ok && /^model_locked: /.test(model.error) && app.ran("d2-model").length === 0, `a worker locked to a model refuses a task on another one (${JSON.stringify(model)})`);
    }

    // ── d3: a model named while its harness's catalog answered, claimed after the catalog failed. ──
    {
      const refusedPick = await app.pick({ harness: "gamma", model: "gamma-m2" });
      const held = idOf(await app.file("core.plain", undefined, { goal: "d3-run", held: true }), "d3's task");
      hooks.listFails.add("gamma");
      const done = await app.release(held);
      hooks.listFails.delete("gamma");
      const runs = tell.over("d3 · the task's runs", app.ran("d3-run"));
      const [record] = await app.records(held);
      check("d3", refusedPick === undefined && done?.status === "completed" && runs.length === 1 && runs[0]!.harness === "gamma" && runs[0]!.model !== "gamma-m2", `the model that couldn't be checked isn't run: gamma runs on its own default (ran ${names(runs)})`);
      check("d3", record?.frozenModel !== "gamma-m2" && /gamma-m2/.test(record?.frozenModelRefusal ?? "") && /couldn't list its models/.test(record?.frozenModelRefusal ?? ""), `the run record names the model it refused and why (${record?.frozenModelRefusal})`);
      evidence.push(`d3 ${names(runs)}; ${record?.frozenModelRefusal}`);
    }

    // ── d4: plan true on a harness that writes fails the claim by name. ──
    await app.pick({ harness: "alpha" });
    {
      const held = idOf(await app.file("core.a", undefined, { goal: "d4-plan-on-alpha", held: true }), "d4's task");
      const refused = await app.release(held, (stored) => ({ ...stored, input: { ...stored.input, plan: true } }));
      check("d4", /plan_unsupported/.test(refused?.error ?? "") && app.ran("d4-plan-on-alpha").length === 0, `a task whose server-written settings say alpha with plan true fails its claim by name, and nothing runs (${refused?.status}: ${refused?.error})`);
    }

    // ── d6: a filer's done check and workspace reach no run. ──
    {
      const filed = idOf(await app.run("core.plain", { mode: "answer", doneWhen: "always", workspace: { host: "/" } }, "d6-answer"), "d6's filing");
      const stored = (await app.row(filed))?.input ?? {};
      const runs = tell.over("d6 · the task's runs", app.ran("d6-answer"));
      check("d6", !("doneWhen" in stored) && !("workspace" in stored), `a filer's doneWhen and workspace are not stored (${JSON.stringify(stored)})`);
      check("d6", runs.length === 1 && runs[0]!.cwd.startsWith(app.root) && runs[0]!.cwd !== "/", `the run works in the mode's own checkout, not the filer's "/" (${runs[0]?.cwd})`);
      const before = (await app.rows()).length;
      const misfit = await app.file("core.plain", { mode: "implement", issue: 142 });
      check("d6", !misfit.ok && /^input_refused: .*"issue"/.test(misfit.error) && (await app.rows()).length === before, `an input that doesn't fit is refused naming the field, and no row is written (${JSON.stringify(misfit)})`);
    }

    // ── d10: run settings stored with no stamp are inert. ──
    {
      const held = idOf(await app.file("core.a", undefined, { goal: "d10-legacy", held: true }), "d10's task");
      await app.release(held, (stored) => unstamped(stored, { harness: "beta", model: "beta-m2" }));
      const runs = tell.over("d10 · the unstamped task's runs", app.ran("d10-legacy"));
      check("d10", runs.length === 1 && runs[0]!.harness === "alpha" && runs[0]!.model !== "beta-m2", `an unstamped row's harness and model are never run: worker a's alpha runs (ran ${names(runs)})`);
    }

    // ── d8: the conversation behind a filing is gone, and one made again under its id is not it. ──
    {
      await app.pick({ harness: "beta" });
      const handed = idOf(await app.file("core.helper", undefined, { goal: "d8-stand-by" }), "d8's task for the helper");
      let below: string | undefined;
      for (let n = 0; n < 400 && below === undefined; n++) {
        below = (await app.row(handed))?.run?.sessionId;
        if (below === undefined) await sleep(25);
      }
      if (below === undefined) check("d8", false, "the helper's task got a session to file from");
      else {
        await app.ended(handed);
        await app.stores.session.delete(app.conversation);
        const made = await app.post(["agent", "sessions"], { userId: USER, sessionId: app.conversation, state: { workerId: "core.lead" } });
        if (made.status !== 201) throw new Error(`setup: the conversation wasn't made again: ${JSON.stringify(made.body)}`);
        const refused = await app.file("core.plain", undefined, { goal: "d8-no-root", on: { flow: "agent", session: below } });
        const filedBelow = (await app.rows(below)).filter((entry) => entry.row.goal === "d8-no-root");
        await sleep(300);
        check("d8", !refused.ok && /no_root/.test(refused.error) && filedBelow.length === 0 && app.ran("d8-no-root").length === 0, `a filing whose conversation is gone is refused by name; nothing is filed and nothing runs (${JSON.stringify(refused)}, ${filedBelow.length} row(s), ran ${names(app.ran("d8-no-root"))})`);
        evidence.push(`d8 ${JSON.stringify(refused).slice(0, 140)}`);
      }
    }
  } finally {
    hooks.listFails.clear();
    await app.state.dispose();
  }

  // ── d1 again, with no pick: the plan harness is the kit's default. ──
  const plans = await boot({ dir, workers: { plain: "" }, defaultHarness: "planner" });
  try {
    const filed = idOf(await plans.run("core.plain", args, "d1-default", { metadata, on: { metadata } }), "d1's no-pick filing");
    const ran = await planRun(plans, filed, "d1-default");
    check("d1", ran.ok && (await plans.row(filed))?.input?.plan === true, `with no pick and a plan harness as the default, the same filing is a plan run (${ran.said}, stored ${JSON.stringify((await plans.row(filed))?.input)})`);
  } finally {
    await plans.state.dispose();
  }
};
