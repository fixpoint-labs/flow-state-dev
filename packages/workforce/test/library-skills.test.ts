/**
 * Library skills: a plugin that hires no worker lends its org skills to every
 * worker in the app, whichever root the worker came from (the folder's own
 * `workforce/`, the user scope, another plugin). Otherwise a skills-only
 * plugin would reach nobody. A name that reaches one worker twice fails the
 * start, naming both copies, never picking one.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { treeHash } from "@flow-state-dev/engine/folder";
import { readWorkforceRoster } from "../src/loader";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const worker = (description: string) => `---\ndescription: ${description}\n---\nYou are ${description}.\n`;
const skill = (name: string) => `---\nname: ${name}\ndescription: The ${name} skill.\n---\n\nDo ${name}.\n`;

/** A `.flow-state/` holding `files`, under a temp folder. */
function flowState(files: Record<string, string>): string {
  const dir = join(mkdtempSync(join(tmpdir(), "fsd-library-skills-")), ".flow-state");
  dirs.push(dirname(dir));
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  return dir;
}

/** The roster of a user scope and a folder scope, with every plugin in the folder enabled at its tree hash. */
async function roster(user: string, folder: string, plugins: readonly string[]) {
  const enables = Object.fromEntries(await Promise.all(plugins.map(async (name) => [name, { hash: await treeHash(join(folder, "plugins", name)) }])));
  return readWorkforceRoster({
    scopes: [
      { path: user, scope: "user" },
      { path: folder, scope: "folder" },
    ],
    trusted: () => true,
    enables: (scope) => (scope === folder ? enables : {}),
    plugin: () => ({ fills: true }),
  });
}

describe("library skills", () => {
  it("reach every worker, from the folder, the user scope and another plugin", async () => {
    const user = flowState({ "workforce/org/workers/mine/WORKER.md": worker("my own worker") });
    const folder = flowState({
      "workforce/org/workers/desk/WORKER.md": worker("the front desk"),
      "plugins/library/workforce/org/skills/review/SKILL.md": skill("review"),
      "plugins/hires/workforce/org/workers/helper/WORKER.md": worker("a plugin's helper"),
    });
    const { workers } = await roster(user, folder, ["library", "hires"]);
    const skills = Object.fromEntries(workers.map((entry) => [entry.id, entry.skills.map((found) => found.name)]));
    expect(skills).toEqual({ mine: ["review"], desk: ["review"], helper: ["review"] });
  });

  it("fails the start when a worker already gets a skill by that name, naming both copies", async () => {
    const user = flowState({});
    const folder = flowState({
      "workforce/org/workers/desk/WORKER.md": worker("the front desk"),
      "workforce/org/skills/review/SKILL.md": skill("review"),
      "plugins/library/workforce/org/skills/review/SKILL.md": skill("review"),
    });
    await expect(roster(user, folder, ["library"])).rejects.toThrow(/Skill "review" reaches worker "desk" from 2 levels — org\/skills\/review and plugin "library"'s org\/skills\/review/);
  });

  it("stays with a plugin's own workers when it hires any", async () => {
    const user = flowState({});
    const folder = flowState({
      "workforce/org/workers/desk/WORKER.md": worker("the front desk"),
      "plugins/hires/workforce/org/workers/helper/WORKER.md": worker("a plugin's helper"),
      "plugins/hires/workforce/org/skills/private/SKILL.md": skill("private"),
    });
    const { workers } = await roster(user, folder, ["hires"]);
    expect(Object.fromEntries(workers.map((entry) => [entry.id, entry.skills.map((found) => found.name)]))).toEqual({ desk: [], helper: ["private"] });
  });
});
