/**
 * Runs the scenario through every option and writes results.json plus a log per option.
 * `node run.ts` (Node 22.18+ strips types) or `node run.ts B` for one option.
 */
import { writeFileSync } from "node:fs";
import { optionA } from "./option-a.ts";
import { optionB } from "./option-b.ts";
import { optionBDeclared } from "./option-b-declared.ts";
import { optionC } from "./option-c.ts";
import { optionD } from "./option-d.ts";
import { runScenario } from "./scenario.ts";

const OPTIONS = { A: optionA, B: optionB, "B+": optionBDeclared, C: optionC, D: optionD, "C+entry": () => optionC({ publish: true }), "D+entry": () => optionD({ publish: true }) };
const only = process.argv[2];
const results: Record<string, unknown> = {};
for (const [k, make] of Object.entries(OPTIONS)) {
  if (only && only !== k) continue;
  const r = runScenario(make());
  results[k] = { checks: r.checks, stats: r.stats };
  writeFileSync(new URL(`./out/${k}.log`, import.meta.url), r.log.join("\n") + "\n");
  console.log(`\n=== ${k}`);
  for (const c of r.checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name} — ${c.detail}`);
}
writeFileSync(new URL("./out/results.json", import.meta.url), JSON.stringify(results, null, 2));
