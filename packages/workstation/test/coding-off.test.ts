// FIX-3258
/**
 * Coding off withholds: the team starts and talks, with no coder on the roster, no coding agent's
 * package loaded and nothing that offers coding. With a repository the read tools still read it;
 * with none they answer that this install has no working folder.
 *
 * Graded on the lab's own host, in process, as a client reads it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { appContextView } from "../flows/lab-context-ref.mts";
import type { CodingState } from "../server/coding-state.ts";
import { openHost, scratch } from "./scripted-host.ts";

// Each coding agent's package, counted as it is loaded: coding off loads none.
const loaded = vi.hoisted(() => ({ "claude-code": 0, codex: 0, cursor: 0 }));
vi.mock("@flow-state-dev/claude-code", async (original) => ((loaded["claude-code"] += 1), original()));
vi.mock("@flow-state-dev/codex", async (original) => ((loaded.codex += 1), original()));
vi.mock("@flow-state-dev/cursor", async (original) => ((loaded.cursor += 1), original()));

const NO_REPOSITORY = (work: string): CodingState => ({ on: false, repository: null, reason: `no git repository holds ${work}`, remedy: `Make one (git init ${work}) and restart.` });
const SET_OFF = (work: string): CodingState => ({ on: false, repository: work, reason: "the coding setting is off", remedy: "Set workstation.coding to true in Settings, and restart." });

describe("Workstation with coding off", () => {
  it("has no coder on the roster and loads no coding agent's package", async () => {
    const s = scratch(false);
    const host = await openHost(s, NO_REPOSITORY(s.work));
    const roster = await host.workforce.roster();
    expect(roster.map((entry) => entry.id)).toContain("teammates.chief-of-staff");
    expect(roster.filter((entry) => entry.flow === "coder")).toEqual([]);
    expect(loaded).toEqual({ "claude-code": 0, codex: 0, cursor: 0 });
  });

  const READ_README = { "teammates.researcher": { toolName: "readProjectSource", args: { path: "README.md", startLine: null, endLine: null } } };

  it("with no repository, keeps the read tools, which answer that this install has no working folder", async () => {
    const s = scratch(false);
    const host = await openHost(s, NO_REPOSITORY(s.work), READ_README);
    await host.say("teammates.researcher", "What does the README say?");
    const said = host.results.join("\n");
    expect(said).toContain("refused");
    expect(said).toContain(`This install has no working folder: no git repository holds ${s.work}.`);
    expect(said).not.toContain("committed words");
  });

  it("in a repository with coding set off, reads a committed file", async () => {
    const s = scratch(true);
    const host = await openHost(s, SET_OFF(s.work), READ_README);
    await host.say("teammates.researcher", "What does the README say?");
    expect(host.results.join("\n")).toContain("committed words");
    expect(loaded).toEqual({ "claude-code": 0, codex: 0, cursor: 0 });
  });

  // Its WORKER.md says nothing of coding being off: the line comes from the app, with the reason and the remedy.
  it("tells the team lead, in its context, that coding is off, why, and how to turn it on", async () => {
    const s = scratch(true);
    const host = await openHost(s, SET_OFF(s.work));
    await host.say("teammates.chief-of-staff", "Fix the typo in the README.");
    expect(host.systems.at(-1)).toContain("Coding is off: the coding setting is off. Set workstation.coding to true in Settings, and restart.");
  });

  // Workforce has no skip-and-report path: a folder's coding worker stops the start, saying which file and which setting.
  it("refuses at start a folder worker on the coding flow, naming its file and the coding setting", async () => {
    const s = scratch(true);
    const scope = join(s.work, ".flow-state");
    const file = join(scope, "workforce", "teams", "teammates", "workers", "fixer", "WORKER.md");
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "---\ndescription: Fixes things.\nflow: coder\n---\n\nYou fix.\n");
    const folders = { scopes: [{ path: scope, scope: "folder" as const }], trusted: (path: string) => path === scope };
    const refused = await openHost(s, SET_OFF(s.work), {}, { folders }).then(
      () => "started",
      (error: Error) => error.message,
    );
    expect(refused).toContain("workforce/teams/teammates/workers/fixer/WORKER.md");
    expect(refused).toContain("flow: coder");
    expect(refused).toContain("workstation.coding");
  });

  // Coding off leaves the coders off the roster, not their names free: a folder worker taking it would stop the start once coding is on again.
  it("keeps a built-in coder's name reserved with coding off", async () => {
    const s = scratch(true);
    const scope = join(s.work, ".flow-state");
    const file = join(scope, "workforce", "teams", "teammates", "workers", "codex", "WORKER.md");
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "---\ndescription: Not a coder.\n---\n\nYou help.\n");
    const folders = { scopes: [{ path: scope, scope: "folder" as const }], trusted: (path: string) => path === scope };
    const refused = await openHost(s, SET_OFF(s.work), {}, { folders }).then(
      () => "started",
      (error: Error) => error.message,
    );
    expect(refused).toContain('"teammates.codex" is a built-in worker\'s name');
  });

  it("says in the app context that there is no working folder and that coding is off, with why and what to do", async () => {
    const s = scratch(false);
    const host = await openHost(s, NO_REPOSITORY(s.work));
    const context = (await host.client.view(appContextView, {})).value;
    expect(context).toMatchObject({
      folder: null,
      folderProblem: null,
      coding: { on: false, reason: `no git repository holds ${s.work}`, remedy: `Make one (git init ${s.work}) and restart.` },
    });
  });
});
