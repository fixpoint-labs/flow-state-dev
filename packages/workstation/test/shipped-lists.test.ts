/**
 * Every worker that ships says which list it is in: one that says nothing lands in *Sessions* by
 * default, and nobody chose that for it.
 */
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));

it("each worker of the built-in team and of the example plugin states its userSession", () => {
  const files = [...globSync("packages/workstation/workforce/teams/*/workers/*/WORKER.md", { cwd: root }), ...globSync("examples/plugins/*/workforce/**/WORKER.md", { cwd: root })];
  expect(files.length).toBeGreaterThan(5);
  expect(files.filter((file) => !/^userSession: (ongoing|as-needed|none)$/m.test(readFileSync(`${root}/${file}`, "utf8").split("\n---")[0]!))).toEqual([]);
});
