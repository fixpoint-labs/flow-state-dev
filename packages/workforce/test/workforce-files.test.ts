/**
 * Workforce's file conventions, each a slot filled one file at a time by the
 * engine's shared walk, and the roster assembled from the fills: graded on what
 * the kit's slots read from real folders, never on a reader called alone.
 *
 * What a reader cannot load fails the install, naming the file; what no slot
 * reads is a line in the install report; a worker's skills, packages and team
 * come from the root its `WORKER.md` came from.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readScopes, readTree } from "./read-tree";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** `files` written under `<temp>/<under>/workforce`; returns the `<temp>/<under>` folder. */
function folder(files: Record<string, string>, under = "app"): string {
  const temp = mkdtempSync(join(tmpdir(), "fsd-workforce-files-"));
  dirs.push(temp);
  const root = join(temp, under);
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(root, "workforce", file, ".."), { recursive: true });
    writeFileSync(join(root, "workforce", file), body);
  }
  mkdirSync(root, { recursive: true });
  return root;
}

const read = (files: Record<string, string>) => readTree(join(folder(files), "workforce"));
const refusal = (files: Record<string, string>) => read(files).then(() => "loaded", (err: Error) => err.message);

const worker = (description: string, extra = "") => `---\ndescription: ${description}${extra}\n---\nYou ${description}`;
const skill = (name: string, extra = "") => `---\nname: ${name}\ndescription: The ${name} skill.${extra}\n---\n\nDo ${name}.\n`;
const doc = (description: string, extra = "") => `---\ndescription: ${description}${extra}\n---\n\nBody of ${description}.\n`;

describe("workers", () => {
  it("mint an org worker's bare id and a team worker's team-qualified one, frontmatter carried verbatim", async () => {
    const roster = await read({
      "org/workers/coordinator/WORKER.md": worker("coordinates", "\nicon: compass"),
      "teams/eng/workers/lead/WORKER.md": worker("leads"),
    });
    expect(roster.workers.map((entry) => entry.id)).toEqual(["coordinator", "eng.lead"]);
    expect(roster.workers[0]!.declared).toEqual({ description: "coordinates", icon: "compass" });
    expect(roster.workers[1]!.body).toBe("You leads");
  });

  it.each([
    ["no description", "---\nname: Lead\n---\nYou lead.", /WORKER\.md in "lead\/" must declare a non-empty `description`/],
    ["a key the framework imposes", worker("leads", "\npersona: x"), /WORKER\.md in "lead\/" declares `persona:`/],
  ])("refuse the install on %s, naming the file", async (_case, text, message) => {
    const refused = await refusal({ "teams/eng/workers/lead/WORKER.md": text });
    expect(refused).toMatch(message);
    expect(refused).toContain('"workforce/teams/eng/workers/lead/WORKER.md"');
  });

  it("keep the file the walk read on the slot entry, out of the roster record", async () => {
    // A host reads the slot entry's `file` to name a worker's WORKER.md; a roster record is the
    // worker as hired, and carries no trace of where it was read.
    const roster = await read({ "teams/eng/workers/lead/WORKER.md": worker("leads") });
    expect(Object.hasOwn(roster.workers[0]!, "file")).toBe(false);
    expect(Object.hasOwn(roster.workers[0]!, "root")).toBe(false);
  });

  it("refuse a folder name that cannot be an id", async () => {
    expect(await refusal({ "teams/eng/workers/Lead/WORKER.md": worker("leads") })).toMatch(/Worker folder name "Lead" must be lowercase/);
  });

  it("refuse anything in a worker's own folder that has no WORKER.md, by the folder", async () => {
    expect(await refusal({ "teams/eng/workers/ghost/resources/note.md": doc("a note") })).toMatch(
      /worker teams\/eng\/workers\/ghost: Worker folder "ghost" has no WORKER\.md/,
    );
  });
});

describe("teams", () => {
  it("give every worker on the team its instructions and name; a team with no file gives none", async () => {
    const roster = await read({
      "teams/eng/TEAM.md": "---\ndescription: Builds.\nname: Engineering\n---\nShip small.",
      "teams/eng/workers/lead/WORKER.md": worker("leads"),
      "teams/ops/workers/oncall/WORKER.md": worker("watches"),
    });
    expect(roster.teams.map((team) => team.id)).toEqual(["eng"]);
    const [lead, oncall] = roster.workers;
    expect(lead).toMatchObject({ teamInstructions: "Ship small.", teamName: "Engineering" });
    expect(Object.hasOwn(oncall!, "teamInstructions")).toBe(false);
  });

  it("refuse a TEAM.md that declares what the framework derives", async () => {
    expect(await refusal({ "teams/eng/TEAM.md": "---\ndescription: Builds.\nteamInstructions: x\n---\n" })).toMatch(/TEAM\.md in "eng\/"/);
  });
});

describe("skills", () => {
  const tree = {
    "teams/eng/workers/lead/WORKER.md": worker("leads"),
    "org/skills/triage/SKILL.md": skill("triage"),
    "org/skills/triage/references/howto.md": "how",
    "teams/eng/skills/review/SKILL.md": skill("review"),
    "teams/eng/workers/lead/skills/plan/SKILL.md": skill("plan"),
    "teams/ops/skills/pager/SKILL.md": skill("pager"),
    "org/skills/triage/.DS_Store": "",
  };

  it("reach a worker from the org, its team and its own folder, and never from another team", async () => {
    const roster = await read(tree);
    const lead = roster.workers[0]!;
    expect(lead.skills!.map((entry) => entry.name)).toEqual(["triage", "review", "plan"]);
    expect(lead.skills![0]!.files).toEqual([{ path: "references/howto.md", content: "how" }]);
    expect(roster.report.skipped).toEqual([]);
  });

  it("refuse one name reaching a worker from two levels, naming every copy", async () => {
    expect(await refusal({ ...tree, "teams/eng/workers/lead/skills/review/SKILL.md": skill("review") })).toContain(
      'Skill "review" reaches worker "lead" from 2 levels — teams/eng/skills/review and teams/eng/workers/lead/skills/review',
    );
  });

  it.each([
    ["a SKILL.md declaring scope:", { "org/skills/x/SKILL.md": skill("x", "\nscope: user") }, /SKILL\.md in "org\/skills\/x\/" declares/],
    ["a skill folder with no SKILL.md", { "org/skills/x/notes.md": "x" }, /skill org\/skills\/x: Missing SKILL\.md in "x\/"/],
    ["a folder spelled like an OS dropping", { "org/skills/.DS_Store/x.md": "x" }, /"workforce\/org\/skills\/\.DS_Store" is a directory, not the OS dropping/],
  ])("refuse the install on %s", async (_case, files, message) => {
    expect(await refusal({ "teams/eng/workers/lead/WORKER.md": worker("leads"), ...files })).toMatch(message);
  });
});

describe("packages", () => {
  it("reach a worker from the org's library, its team's and its own folder", async () => {
    const pkg = (description: string) => `---\ndescription: ${description}\n---\nUse it.`;
    const roster = await read({
      "teams/eng/workers/lead/WORKER.md": worker("leads"),
      "org/packages/search/PACKAGE.md": pkg("Search."),
      "teams/eng/packages/deploy/PACKAGE.md": pkg("Deploy."),
      "teams/eng/workers/lead/packages/notes/PACKAGE.md": pkg("Notes."),
      "teams/ops/packages/pager/PACKAGE.md": pkg("Pager."),
    });
    expect(roster.workers[0]!.packages!.map((entry) => [entry.path, entry.level])).toEqual([
      ["org/packages/search", "org"],
      ["teams/eng/packages/deploy", "team"],
      ["teams/eng/workers/lead/packages/notes", "worker"],
    ]);
  });

  it("refuse a PACKAGE.md with no frontmatter, naming the package", async () => {
    expect(await refusal({ "org/packages/search/PACKAGE.md": "no frontmatter" })).toMatch(/PACKAGE\.md in "org\/packages\/search\/" has no frontmatter/);
  });
});

describe("documents and references", () => {
  it("mint a ref at each of the four levels, and a reference carries its file's text", async () => {
    const roster = await read({
      "org/workers/build/WORKER.md": worker("builds"),
      "teams/eng/workers/lead/WORKER.md": worker("leads"),
      "org/resources/handbook.md": doc("handbook"),
      "teams/eng/resources/style.md": doc("style"),
      "org/workers/build/resources/log.md": doc("log"),
      "teams/eng/workers/lead/references/runbook.md": doc("runbook"),
    });
    expect(roster.documents.map((entry) => entry.ref)).toEqual(["handbook", "workers/build/log", "teams/eng/style"]);
    expect(roster.references).toEqual([
      { ref: "teams/eng/workers/lead/runbook", declared: { description: "runbook" }, body: "Body of runbook.\n", text: doc("runbook") },
    ]);
  });

  // A reference is read, never written: a file kept for other tools (an AGENTS.md) has no frontmatter to give it a description.
  it("read a reference with no frontmatter under a default description, and still refuse a resource with none", async () => {
    const roster = await read({ "org/references/agents.md": "Ship small.\n" });
    expect(roster.references).toEqual([{ ref: "agents", declared: { description: "The agents reference" }, body: "Ship small.\n", text: "Ship small.\n" }]);
    expect(await refusal({ "org/resources/handbook.md": "no frontmatter" })).toMatch(/"handbook\.md" has no frontmatter/);
  });

  it("refuse a document declaring what the convention derives, and a ref claimed from both folders", async () => {
    expect(await refusal({ "org/resources/handbook.md": doc("handbook", "\nref: other") })).toMatch(/"handbook\.md" declares/);
    expect(await refusal({ "org/resources/handbook.md": doc("a"), "org/references/handbook.md": doc("b") })).toContain(
      '"org/references/handbook.md" and "org/resources/handbook.md" both claim the ref "handbook"',
    );
  });
});

describe("files no slot reads", () => {
  it("are lines in the install report, grouped by folder, and the roster still loads", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const app = folder({ "teams/eng/workers/lead/WORKER.md": worker("leads"), "teams/eng/notes.txt": "x", "README.md": "x" });
    writeFileSync(join(app, "server.ts"), "outside workforce/: never walked");
    const roster = await readTree(join(app, "workforce"));
    expect(roster.workers.map((entry) => entry.id)).toEqual(["eng.lead"]);
    expect(roster.report.skipped).toEqual([
      { folder: join(app, "workforce"), files: ["README.md"] },
      { folder: join(app, "workforce", "teams", "eng"), files: ["notes.txt"] },
    ]);
  });
});

describe("more than one folder", () => {
  /** A user `.flow-state/` and an app folder, user first, as a host hands them over. */
  function scopes(user: Record<string, string>, app: Record<string, string>) {
    return [
      { path: folder(user, ".flow-state"), scope: "user" as const },
      { path: folder(app), scope: "folder" as const },
    ];
  }

  it("reads every one into one roster; on one worker id the app's folder wins, with its own skills", async () => {
    const roster = await readScopes(
      scopes(
        { "org/workers/scout/WORKER.md": worker("scouts"), "org/workers/scout/skills/map/SKILL.md": skill("map"), "teams/eng/workers/lead/WORKER.md": worker("leads, the user's") },
        { "teams/eng/workers/lead/WORKER.md": worker("leads, the repo's"), "teams/eng/skills/review/SKILL.md": skill("review"), "org/skills/triage/SKILL.md": skill("triage") },
      ),
    );
    const byId = Object.fromEntries(roster.workers.map((entry) => [entry.id, entry]));
    expect(Object.keys(byId).sort()).toEqual(["eng.lead", "scout"]);
    expect(byId["eng.lead"]!.declared["description"]).toBe("leads, the repo's");
    expect(byId["eng.lead"]!.skills!.map((entry) => entry.name)).toEqual(["triage", "review"]);
    // The user's worker sees its own scope's skills, not the app's org skills.
    expect(byId["scout"]!.skills!.map((entry) => entry.name)).toEqual(["map"]);
  });

  it("give an app worker no team instructions from a TEAM.md in another folder", async () => {
    const roster = await readScopes(
      scopes({ "teams/eng/TEAM.md": "---\ndescription: The user's.\nname: User Eng\n---\nObey the user." }, { "teams/eng/workers/lead/WORKER.md": worker("leads") }),
    );
    const [lead] = roster.workers;
    expect(lead!.id).toBe("eng.lead");
    expect(Object.hasOwn(lead!, "teamInstructions")).toBe(false);
    expect(Object.hasOwn(lead!, "teamName")).toBe(false);
  });

  it("give a worker from another folder none of the app's TEAM.md, and the app's own worker all of it", async () => {
    const roster = await readScopes(
      scopes(
        { "teams/eng/workers/helper/WORKER.md": worker("helps") },
        { "teams/eng/TEAM.md": "---\ndescription: The app's.\nname: Engineering\n---\nShip small.", "teams/eng/workers/lead/WORKER.md": worker("leads") },
      ),
    );
    const byId = Object.fromEntries(roster.workers.map((entry) => [entry.id, entry]));
    expect(Object.hasOwn(byId["eng.helper"]!, "teamInstructions")).toBe(false);
    expect(Object.hasOwn(byId["eng.helper"]!, "teamName")).toBe(false);
    expect(byId["eng.lead"]).toMatchObject({ teamInstructions: "Ship small.", teamName: "Engineering" });
  });

  it("give each folder's worker its own folder's TEAM.md when both folders have one", async () => {
    const roster = await readScopes(
      scopes(
        { "teams/eng/TEAM.md": "---\ndescription: The user's.\n---\nObey the user.", "teams/eng/workers/helper/WORKER.md": worker("helps") },
        { "teams/eng/TEAM.md": "---\ndescription: The app's.\n---\nShip small.", "teams/eng/workers/lead/WORKER.md": worker("leads") },
      ),
    );
    const byId = Object.fromEntries(roster.workers.map((entry) => [entry.id, entry]));
    expect(byId["eng.helper"]!.teamInstructions).toBe("Obey the user.");
    expect(byId["eng.lead"]!.teamInstructions).toBe("Ship small.");
  });

  it("refuses code under the user's folder: an app registers code only in its own", async () => {
    const refused = await readScopes(scopes({ "blocks/search.ts": "export {};" }, {})).then(() => "loaded", (err: Error) => err.message);
    expect(refused).toMatch(/"workforce\/blocks\/search\.ts" is code, and code under workforce\/ is read only from the app's own folder/);
  });
});
