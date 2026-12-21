/**
 * Library skills: a plugin that hires no worker lends the org skills its
 * `workingRoot` reads to every worker in the app, whichever root the worker
 * came from (the folder's own `workforce/`, the user scope, another plugin).
 * Only those: their enable hash covers the named files, so no plugin enabled
 * before lending existed starts lending unasked. A name that reaches one
 * worker twice fails the start, naming both copies, never picking one.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readPluginTree } from "@flow-state-dev/engine/folder";
import { readWorkforceRoster } from "../src/loader";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const worker = (description: string) => `---\ndescription: ${description}\n---\nYou are ${description}.\n`;
const skill = (name: string) => `---\nname: ${name}\ndescription: The ${name} skill.\n---\n\nDo ${name}.\n`;

/** `files` under `dir`. */
function plant(dir: string, files: Record<string, string>): void {
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
}

/** A `.flow-state/` holding `files`, under a temp folder: its working root. */
function flowState(files: Record<string, string>): string {
  const dir = join(mkdtempSync(join(tmpdir(), "fsd-library-skills-")), ".flow-state");
  dirs.push(dirname(dir));
  plant(dir, files);
  return dir;
}

/** A plugin `name` in `folder` that reads `.agents/skills/` of its working root, which holds `skills`. */
function lender(folder: string, name: string, skills: readonly string[]): Record<string, string> {
  for (const found of skills) {
    mkdirSync(join(dirname(folder), ".agents/skills", found), { recursive: true });
    writeFileSync(join(dirname(folder), ".agents/skills", found, "SKILL.md"), skill(found));
  }
  return { [`plugins/${name}/package.json`]: JSON.stringify({ name, flowState: { workingRoot: { "workforce/org/skills/": ".agents/skills/" } } }) };
}

/** The roster of a user scope and a folder scope, with every plugin in the folder enabled at the gate's hash. */
async function roster(user: string, folder: string, plugins: readonly string[]) {
  const enables = Object.fromEntries(await Promise.all(plugins.map(async (name) => [name, { hash: (await readPluginTree(join(folder, "plugins", name), { workingRoot: dirname(folder) })).hash }])));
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
      "plugins/hires/workforce/org/workers/helper/WORKER.md": worker("a plugin's helper"),
    });
    plant(folder, lender(folder, "library", ["review"]));
    const { workers } = await roster(user, folder, ["library", "hires"]);
    const skills = Object.fromEntries(workers.map((entry) => [entry.id, entry.skills.map((found) => found.name)]));
    expect(skills).toEqual({ mine: ["review"], desk: ["review"], helper: ["review"] });
  });

  // A skills-only plugin enabled before lending existed keeps its hash: it must not start reaching every prompt unasked.
  it("never lend a plugin's own org skills, only the ones its workingRoot reads", async () => {
    const user = flowState({ "workforce/org/workers/mine/WORKER.md": worker("my own worker") });
    const folder = flowState({
      "workforce/org/workers/desk/WORKER.md": worker("the front desk"),
      "plugins/library/package.json": JSON.stringify({ name: "library", flowState: {} }),
      "plugins/library/workforce/org/skills/review/SKILL.md": skill("review"),
    });
    const { workers } = await roster(user, folder, ["library"]);
    expect(Object.fromEntries(workers.map((entry) => [entry.id, entry.skills.map((found) => found.name)]))).toEqual({ mine: [], desk: [] });
  });

  it("fails the start when a worker already gets a skill by that name, naming both copies", async () => {
    const user = flowState({});
    const folder = flowState({
      "workforce/org/workers/desk/WORKER.md": worker("the front desk"),
      "workforce/org/skills/review/SKILL.md": skill("review"),
    });
    plant(folder, lender(folder, "library", ["review"]));
    await expect(roster(user, folder, ["library"])).rejects.toThrow(/Skill "review" reaches worker "desk" from 2 levels — org\/skills\/review and plugin "library"'s org\/skills\/review\. Remove one/);
  });

  // A repo often keeps one skill in both .agents/skills/ and .claude/skills/: the fix is a plugin turned off, not a file deleted.
  it("tells the user to turn one plugin off when two plugins lend the same skill", async () => {
    const folder = flowState({ "workforce/org/workers/desk/WORKER.md": worker("the front desk") });
    plant(folder, lender(folder, "agents", ["review"]));
    plant(folder, { "plugins/claude/package.json": JSON.stringify({ name: "claude", flowState: { workingRoot: { "workforce/org/skills/": ".claude/skills/" } } }) });
    plant(dirname(folder), { ".claude/skills/review/SKILL.md": skill("review") });
    await expect(roster(flowState({}), folder, ["agents", "claude"])).rejects.toThrow(
      /plugin "agents"'s org\/skills\/review and plugin "claude"'s org\/skills\/review\. Turn one of the plugins off/,
    );
  });

  // `workingRoot` is folder scope only: a user-scope plugin reads nothing outside its folder, so it has nothing to lend.
  it("never lend from a user-scope plugin", async () => {
    const user = flowState({
      "workforce/org/workers/mine/WORKER.md": worker("my own worker"),
      "plugins/library/package.json": JSON.stringify({ name: "library", flowState: {} }),
      "plugins/library/workforce/org/skills/review/SKILL.md": skill("review"),
    });
    const folder = flowState({ "workforce/org/workers/desk/WORKER.md": worker("the front desk") });
    const enables = { library: { hash: (await readPluginTree(join(user, "plugins/library"))).hash } };
    const { workers } = await readWorkforceRoster({
      scopes: [
        { path: user, scope: "user" },
        { path: folder, scope: "folder" },
      ],
      trusted: () => true,
      enables: (scope) => (scope === user ? enables : {}),
      plugin: () => ({ fills: true }),
    });
    expect(Object.fromEntries(workers.map((entry) => [entry.id, entry.skills.map((found) => found.name)]))).toEqual({ mine: [], desk: [] });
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

describe("references a plugin reads through workingRoot", () => {
  // A file kept for other tools, such as `AGENTS.md`, has no frontmatter: it is read under "The <name> reference".
  it("read a file with no frontmatter under a default description", async () => {
    const folder = flowState({
      "workforce/org/workers/desk/WORKER.md": worker("the front desk"),
      "plugins/agents/package.json": JSON.stringify({ name: "agents", flowState: { workingRoot: { "workforce/org/references/agents.md": "AGENTS.md" } } }),
    });
    writeFileSync(join(dirname(folder), "AGENTS.md"), "Ship small.\n");
    const { references } = await roster(flowState({}), folder, ["agents"]);
    expect(references).toEqual([{ ref: "agents", declared: { description: "The agents reference" }, body: "Ship small.\n", text: "Ship small.\n" }]);
  });
});
