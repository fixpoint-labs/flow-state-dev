/**
 * Every worker that ships says which list it is in: one that says nothing lands in *Sessions* by
 * default, and nobody chose that for it.
 */
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { PLUGIN_MANAGER_WORKER } from "../src/lib/plugin-draft";
import { LEAD_WORKER } from "../src/lib/roster";

const root = fileURLToPath(new URL("../../..", import.meta.url));

it("each worker of the built-in team and of the example plugin states its userSession", () => {
  const files = [...globSync("packages/workstation/workforce/teams/*/workers/*/WORKER.md", { cwd: root }), ...globSync("examples/plugins/*/workforce/**/WORKER.md", { cwd: root })];
  expect(files.length).toBeGreaterThan(5);
  expect(files.filter((file) => !/^userSession: (ongoing|as-needed|none)$/m.test(readFileSync(`${root}/${file}`, "utf8").split("\n---")[0]!))).toEqual([]);
});

it("the team's lead and Plugin Manager, who plan with you and file the work as tasks, are the ongoing ones", () => {
  const files = globSync("packages/workstation/workforce/teams/teammates/workers/*/WORKER.md", { cwd: root });
  const ongoing = files.filter((file) => /^userSession: ongoing$/m.test(readFileSync(`${root}/${file}`, "utf8").split("\n---")[0]!));
  expect(ongoing.map((file) => `teammates.${file.split("/").at(-2)}`).sort()).toEqual([LEAD_WORKER, PLUGIN_MANAGER_WORKER].sort());
});
