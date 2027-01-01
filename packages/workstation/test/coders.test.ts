// FIX-3351.
/**
 * A teammate's coders: one per coding agent on the team, and what its prompt says of the ones on its
 * own list (which it can use, which it prefers, and the order it chooses in). Read off the lab's own
 * host: the roster as the page reads it, and the system text the model was given.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type { ModelsByHarness } from "@flow-state-dev/harness-manager/kit";
import { openHost, scratch } from "./scripted-host.ts";

const LEAD = "teammates.chief-of-staff";
const CODERS = ["teammates.claude-code", "teammates.codex", "teammates.cursor"];

const coding = (settings: { codingWorkIn?: "current-branch"; codingLandOn?: "local-branch"; codingModels?: ModelsByHarness } = {}) => {
  const s = scratch(true);
  return { s, host: openHost(s, { on: true, repository: s.work }, {}, { scriptedHarnessStepMs: 1, ...settings }) };
};

describe("the team's coders", () => {
  it("are one for each coding agent, each naming its own", async () => {
    const host = await coding().host;
    const coders = (await host.workforce.roster()).filter((entry) => entry.flow === "coder");
    expect(coders.map(({ id, settings }) => [id, settings.harness])).toEqual([
      ["teammates.claude-code", "claude-code"],
      ["teammates.codex", "codex"],
      ["teammates.cursor", "cursor"],
    ]);
  });
});

// The edit form offers what a roster row says its flow shows, so each of those must save.
describe("the settings the edit form offers", () => {
  it("are all accepted for every teammate you talk to, and Plugin Manager is offered no preferred coder", async () => {
    const host = await coding().host;
    const values: Record<string, unknown> = { icon: "hex", color: "teal", suggestions: ["Say hello"], preferredCoder: "teammates.claude-code" };
    const teammates = (await host.workforce.roster()).filter((entry) => entry.userSession !== "none");
    // Not the model: a save checks that against the server's keys, and the scripted one has none.
    for (const { id, shownSettings } of teammates) {
      await host.workforce.edit({ id, settingsPatch: Object.fromEntries(shownSettings.filter((key) => key !== "model").map((key) => [key, values[key]])) });
    }
    const shown = Object.fromEntries(teammates.map((entry) => [entry.id, entry.shownSettings]));
    expect(shown[LEAD]).toContain("preferredCoder");
    expect(shown["teammates.plugin-manager"]).toEqual(["icon", "color", "avatar", "model"]);
    await expect(host.workforce.edit({ id: "teammates.plugin-manager", settingsPatch: { preferredCoder: "teammates.claude-code" } })).rejects.toThrow('"preferredCoder" is not a declared setting');
  });
});

describe("what a teammate is told of its coders", () => {
  /** The part of `worker`'s prompt that tells it its coders, or `undefined`. */
  const told = async (host: Awaited<ReturnType<typeof openHost>>, worker: string) => {
    await host.say(worker, "Hello");
    return /Your coders[\s\S]*?(?=\\n\\n|"|$)/.exec(host.systems.at(-1)!)?.[0];
  };

  it("lists each with its agent and says to ask when nothing settles which", async () => {
    const said = await told(await coding().host, LEAD);
    for (const id of CODERS) expect(said).toContain(id);
    expect(said).toContain("on Codex");
    expect(said).toContain("ask the user which");
    expect(said).not.toContain("preferred");
  });

  // Told nothing, it would ask the user where each task goes, or say a pull request is coming when none is.
  it("says where a coding task works and lands when it doesn't say, by the folder's settings", async () => {
    expect(await told(await coding().host, LEAD)).toContain("works in a worktree of its own, and a new pull request is opened when it finishes");
    const said = await told(await coding({ codingWorkIn: "current-branch", codingLandOn: "local-branch" }).host, LEAD);
    expect(said).toContain("works in the user's current branch, where its commits stay");
    expect(said).toContain('filed in a worktree works on a branch of its own, and its commits stay on its local branch');
  });

  // FIX-3520. Told when nobody chose a model for either, it would sort every task for nothing; never told, the choice would never apply.
  it("says to file simple and complex tasks as such only when the user chose a model for one", async () => {
    expect(await told(await coding({ codingModels: { codex: { default: "codex-m2" } } }).host, LEAD)).not.toContain("complexity");
    expect(await told(await coding({ codingModels: { codex: { simple: "codex-m1" } } }).host, LEAD)).toContain("input.complexity");
  });

  it("names the preferred one its settings hold", async () => {
    const host = await coding().host;
    await host.workforce.edit({ id: LEAD, settingsPatch: { preferredCoder: "teammates.codex" } });
    expect(await told(host, LEAD)).toContain("your preferred coder, teammates.codex");
  });

  it("leaves out a coder taken off its list, and a preference for it counts as none", async () => {
    const host = await coding().host;
    await host.workforce.edit({ id: LEAD, settingsPatch: { preferredCoder: "teammates.codex", delegatesExcept: ["teammates.codex"] } });
    const said = await told(host, LEAD);
    expect(said).toContain("teammates.cursor");
    expect(said).not.toContain("teammates.codex");
    expect(said).not.toContain("preferred");
  });

  it("says nothing to a teammate with no coder on its list", async () => {
    expect(await told(await coding().host, "teammates.writer")).toBeUndefined();
  });

  it("leaves out a coder hired before one had to name its coding agent", async () => {
    const { s, host: opening } = coding();
    const host = await opening;
    await host.workforce.hire({ id: "handy", flow: "coder", settings: { name: "Handy", harness: "cursor" } });
    expect(await told(host, LEAD)).toContain("handy");
    const db = new DatabaseSync(join(s.root, "workstation.sqlite"));
    // The entry as an earlier version saved it: a hire can't write one now.
    expect(db.prepare(`UPDATE resource_state SET state = json_remove(state, '$.settings.harness') WHERE state LIKE '%Handy%'`).run().changes).toBe(1);
    db.close();
    const said = await told(host, LEAD);
    expect(said).toContain("teammates.cursor");
    expect(said).not.toContain("handy");
    expect(said).not.toContain("undefined");
  });

  it("tells a teammate whose saved list names the old coder which ones there are now", async () => {
    const host = await coding().host;
    await host.workforce.edit({ id: LEAD, settingsPatch: { delegates: ["teammates.writer", "teammates.coder"] } });
    await host.say(LEAD, "Hello");
    const said = host.systems.at(-1)!;
    expect(said).toContain("teammates.coder is gone");
    for (const id of CODERS) expect(said).toContain(id);
  });
});

it("refuses at start a folder's worker whose list names the old coder, naming the new ones", async () => {
  const s = scratch(true);
  const scope = join(s.work, ".flow-state");
  const file = join(scope, "workforce", "teams", "teammates", "workers", "planner", "WORKER.md");
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, "---\ndescription: Plans.\ndelegates: [teammates.coder]\n---\n\nYou plan.\n");
  const folders = { scopes: [{ path: scope, scope: "folder" as const }], trusted: (path: string) => path === scope };
  const refused = await openHost(s, { on: true, repository: s.work }, {}, { folders, scriptedHarnessStepMs: 1 }).then(
    () => "started",
    (error: Error) => error.message,
  );
  expect(refused).toContain("workers/planner/WORKER.md");
  for (const id of CODERS) expect(refused).toContain(id);
});
