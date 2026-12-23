/**
 * Leg d on the closure's host: what a task carries, and what it can't. d3 (a
 * model whose agent's list failed after it was filed) and d6 (a filer's
 * `doneWhen` and `workspace` reach no run).
 *
 * A refusal is graded on what was stored and what ran. Its code is read too,
 * since the code is what a filer is told; its wording is not.
 */
import { boot, hooks, idOf, label, type Ran } from "../host/host.mts";
import type { Leg } from "../rows.mts";

const names = (runs: Ran[]) => runs.map((r) => `${r.harness}/${label(r.model)}/${r.access ?? "no access"}`).join(", ") || "nothing";

export const legD: Leg = async ({ check, tell, dir, evidence }) => {
  const app = await boot({ dir, workers: { a: "harness: alpha\n", g: "harness: gamma\n" }, commits: true });
  try {
    // ── d3: a model named while its harness's catalog answered, claimed after the catalog failed. ──
    {
      const held = idOf(await app.file("core.g", { model: "gamma-m2" }, { goal: "d3-run", held: true }), "d3's task");
      hooks.listFails.add("gamma");
      const done = await app.release(held);
      hooks.listFails.delete("gamma");
      const runs = tell.over("d3 · the task's runs", app.ran("d3-run"));
      const [record] = await app.records(held);
      check("d3", done?.status === "done" && runs.length === 1 && runs[0]!.harness === "gamma" && runs[0]!.model !== "gamma-m2", `the model that couldn't be checked isn't run: gamma runs on its own default (ran ${names(runs)})`);
      check("d3", record?.frozenModel !== "gamma-m2" && /gamma-m2/.test(record?.frozenModelRefusal ?? "") && /couldn't list its models/.test(record?.frozenModelRefusal ?? ""), `the run record names the model it refused and why (${record?.frozenModelRefusal})`);
      evidence.push(`d3 ${names(runs)}; ${record?.frozenModelRefusal}`);
    }

    // ── d6: a filer's done check and workspace reach no run. ──
    {
      const filed = idOf(await app.run("core.a", { mode: "answer", doneWhen: "always", workspace: { host: "/" } }, "d6-answer"), "d6's filing");
      const stored = (await app.row(filed))?.input ?? {};
      const runs = tell.over("d6 · the task's runs", app.ran("d6-answer"));
      check("d6", !("doneWhen" in stored) && !("workspace" in stored), `a filer's doneWhen and workspace are not stored (${JSON.stringify(stored)})`);
      check("d6", runs.length === 1 && runs[0]!.cwd.startsWith(app.root) && runs[0]!.cwd !== "/", `the run works in the mode's own checkout, not the filer's "/" (${runs[0]?.cwd})`);
      const before = (await app.rows()).length;
      const misfit = await app.file("core.a", { mode: "implement", issue: 142 });
      check("d6", !misfit.ok && /^input_refused: .*"issue"/.test(misfit.error) && (await app.rows()).length === before, `an input that doesn't fit is refused naming the field, and no row is written (${JSON.stringify(misfit)})`);
    }
  } finally {
    hooks.listFails.clear();
    await app.state.dispose();
  }
};
