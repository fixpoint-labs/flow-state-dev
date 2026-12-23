/**
 * The team is the built-in workers plus the user's and the folder's own: a worker in
 * `~/.flow-state/workforce/` or a trusted folder's `.flow-state/workforce/` joins the roster, and
 * one in a folder nobody trusted doesn't. A worker there that claims a built-in's name, or the
 * privileges the host gives by worker (the reviewers' tool, Plugin Manager's mixin or flow), stops
 * the start, naming its file: otherwise a folder's copy of the lead's `WORKER.md` would inherit the
 * reviewers' tool by its file name. A worker there may declare its own `delegates`.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createClient } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { treeHash, type FolderSources } from "@flow-state-dev/engine/folder";
import { checkPlugin } from "@flow-state-dev/app/host";
import { defineKit, slot } from "@flow-state-dev/core";
import { z } from "zod";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { openTeammates } from "../host.mts";
import { openBuiltInTeam } from "../server/built-in-team.ts";
import { readWorkforceRoster } from "@flow-state-dev/workforce/loader";

const WORKERS = fileURLToPath(new URL("../workforce/teams/teammates/workers", import.meta.url));
const BUILT_IN = readdirSync(WORKERS).map((name) => `teammates.${name}`).sort();
/** The built-in lead: the one worker file that delegates to all, and holds the reviewers' tool. */
const LEAD = readdirSync(WORKERS).find((name) => readFileSync(join(WORKERS, name, "WORKER.md"), "utf8").includes("delegates: all"))!;
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A scratch user scope and folder scope, and a writer of worker files into either. */
function scratch() {
  const root = mkdtempSync(join(tmpdir(), "teammates-folder-workers-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  execFileSync("git", ["init", "-q", repo]);
  const user = join(root, "home", ".flow-state");
  const folder = join(repo, ".flow-state");
  const worker = (scope: string, path: string, frontmatter = "") => {
    const file = join(scope, "workforce", path, "WORKER.md");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `---\ndescription: A worker from a scope.\n${frontmatter}---\n\nYou help.\n`);
    return file;
  };
  return { root, repo, user, folder, worker };
}

/** The scopes as the start hook hands them: the user's, then the folder's behind `trusted`. */
const sources = (s: ReturnType<typeof scratch>, trusted: boolean): FolderSources => ({
  scopes: [
    { path: s.user, scope: "user" },
    { path: s.folder, scope: "folder" },
  ],
  trusted: (path) => trusted && path === s.folder,
});

/** A file as a refusal names it: its path under its scope, then the scope and its folder. */
const named = (scope: string, kind: "user" | "folder", file: string) => `"${relative(scope, file)}" in the ${kind} scope (${scope})`;

async function open(s: ReturnType<typeof scratch>, folders?: FolderSources, kits?: Parameters<typeof openTeammates>[0]["kits"]) {
  const flowState = await openTeammates({
    store: join(s.root, "teammates.sqlite"),
    model: "openai/gpt-6-luna",
    userId: "alice",
    workdir: s.repo,
    runsRoot: join(s.root, "runs"),
    scriptedHarnessStepMs: 50,
    // No turn runs here; a resolver of our own keeps the runner's model variables out of it.
    modelResolver: Object.assign((modelId: string) => ({ modelId }), { resolveId: (id: string) => id }) as never,
    ...(folders === undefined ? {} : { folders }),
    ...(kits === undefined ? {} : { kits }),
  });
  cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());
  const loopback = createInProcessFetch(flowState as never) as unknown as typeof fetch;
  const workforce = createWorkforceClient(createClient({ userId: "alice", baseUrl: "", fetcher: (input, init) => loopback(input, init) }));
  return (await workforce.roster()).map((entry) => entry.id).sort();
}

describe("the team reads the user's and the folder's workers", () => {
  it("lists a trusted folder's worker and the user's own beside the built-in team", async () => {
    const s = scratch();
    s.worker(s.folder, "teams/teammates/workers/proofreader");
    s.worker(s.user, "org/workers/scribe");
    expect(await open(s, sources(s, true))).toEqual([...BUILT_IN, "scribe", "teammates.proofreader"].sort());
  });

  it("leaves an untrusted folder's worker unread, and still reads the user's", async () => {
    const s = scratch();
    s.worker(s.folder, "teams/teammates/workers/proofreader");
    s.worker(s.user, "org/workers/scribe");
    expect(await open(s, sources(s, false))).toEqual([...BUILT_IN, "scribe"].sort());
  });

  it("reads only the built-in team when no folders are handed over", async () => {
    const s = scratch();
    s.worker(s.folder, "teams/teammates/workers/proofreader");
    expect(await open(s)).toEqual(BUILT_IN);
  });
});

describe("the built-in team, filled in code", () => {
  it("keeps its team's instructions on its own workers, and gives none to a folder worker on the same team", async () => {
    const s = scratch();
    s.worker(s.folder, "teams/teammates/workers/proofreader");
    const team = await openBuiltInTeam(fileURLToPath(new URL("../workforce", import.meta.url)), sources(s, true), { model: "openai/gpt-6-luna" });
    for (const worker of team.roster.workers) expect(worker.teamName, worker.id).toBe("Teammates");
    const roster = await readWorkforceRoster(sources(s, true));
    expect(roster.workers.find((worker) => worker.id === "teammates.proofreader")?.teamName).toBeUndefined();
  });
});

describe("what only the built-in team has", () => {
  it("refuses a folder worker named like the lead, naming the file and the built-in", async () => {
    const s = scratch();
    const file = s.worker(s.folder, `teams/teammates/workers/${LEAD}`, "delegates: all\n");
    await expect(open(s, sources(s, true))).rejects.toThrow(`${named(s.folder, "folder", file)}: "teammates.${LEAD}" is a built-in worker's name`);
  });

  it("refuses the folder's claim when the user's own claims the same name too", async () => {
    const s = scratch();
    s.worker(s.user, "teams/teammates/workers/codex");
    const folderFile = s.worker(s.folder, "teams/teammates/workers/codex");
    await expect(open(s, sources(s, true))).rejects.toThrow(`${named(s.folder, "folder", folderFile)}: "teammates.codex"`);
  });

  it("refuses a worker under a new name that declares the reviewers' tool", async () => {
    const s = scratch();
    const auditor = s.worker(s.folder, "org/workers/auditor", "mixins:\n  githubReviewers: [tool]\n");
    await expect(open(s, sources(s, true))).rejects.toThrow(`${named(s.folder, "folder", auditor)}: declares \`mixins.githubReviewers\``);
  });

  // A folder's or the user's worker hands work on like a built-in one: the page reads its list off the team.
  it("starts with a user's and a folder's worker that declare delegates, and lists them beside the built-in team's", async () => {
    const s = scratch();
    s.worker(s.user, "org/workers/router", "delegates: all\n");
    s.worker(s.folder, "org/workers/lead", "delegates: [teammates.codex, org.router]\n");
    const team = await openBuiltInTeam(fileURLToPath(new URL("../workforce", import.meta.url)), sources(s, true), { model: "openai/gpt-6-luna" });
    expect(team.delegates.router).toBe("all");
    expect(team.delegates.lead).toEqual(["teammates.codex", "org.router"]);
    expect(team.delegates[`teammates.${LEAD}`]).toBe("all");
  });

  // Plugin Manager's tools write code that runs with the operator's rights once applied.
  it("refuses a worker that picks Plugin Manager's mixin, or runs on its flow", async () => {
    const s = scratch();
    const mixin = s.worker(s.folder, "org/workers/tinkerer", "mixins:\n  plugins: [tools]\n");
    const flow = s.worker(s.user, "org/workers/builder", "flow: plugins\n");
    const refused = open(s, sources(s, true));
    await expect(refused).rejects.toThrow(`${named(s.folder, "folder", mixin)}: declares \`mixins.plugins\``);
    await expect(refused).rejects.toThrow(`${named(s.user, "user", flow)}: runs on \`flow: plugins\``);
  });

  it("ignores a claim in a folder nobody trusted, which is never read", async () => {
    const s = scratch();
    s.worker(s.folder, `teams/teammates/workers/${LEAD}`);
    expect(await open(s, sources(s, false))).toEqual(BUILT_IN);
  });
});

describe("an enabled plugin", () => {
  it("whose required file another kit reads starts, and its worker joins: the check reads only Workforce's slots, the start checks the rest", async () => {
    const s = scratch();
    const plugin = join(s.user, "plugins", "notes-plugin");
    mkdirSync(join(plugin, "notes"), { recursive: true });
    writeFileSync(join(plugin, "package.json"), JSON.stringify({ name: "notes-plugin", version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.7.0 <0.8.0" }, flowState: { required: ["notes/hello.md"] } }));
    writeFileSync(join(plugin, "notes", "hello.md"), "Hello.\n");
    s.worker(plugin, "org/workers/greeter");
    const hash = await treeHash(plugin);
    const folders: FolderSources = { ...sources(s, true), enables: (scope): Record<string, { hash: string }> => (scope === s.user ? { "notes-plugin": { hash } } : {}), plugin: checkPlugin };
    // The app's own kit reads `notes/*.md`, so the plugin's required file has a reader at start.
    const notes = defineKit({ name: "notes", slots: { notes: slot.keyed(z.string(), { files: "notes/*.md", read: (file) => ({ [file.path]: file.text }) }) }, install: () => ({ flows: [] }) });
    expect(await open(s, folders, [notes()])).toEqual([...BUILT_IN, "greeter"].sort());
    // The page groups the sidebar by it: the plugin's worker, and never the user's own.
    s.worker(s.user, "org/workers/mine");
    const team = await openBuiltInTeam(fileURLToPath(new URL("../workforce", import.meta.url)), folders, { model: "openai/gpt-6-luna" });
    expect(team.plugins).toEqual({ greeter: "notes-plugin" });
  });

  it("whose required file no kit reads still stops the start, at the app's install", async () => {
    const s = scratch();
    const plugin = join(s.user, "plugins", "notes-plugin");
    mkdirSync(join(plugin, "notes"), { recursive: true });
    writeFileSync(join(plugin, "package.json"), JSON.stringify({ name: "notes-plugin", version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.7.0 <0.8.0" }, flowState: { required: ["notes/hello.md"] } }));
    writeFileSync(join(plugin, "notes", "hello.md"), "Hello.\n");
    const hash = await treeHash(plugin);
    const folders: FolderSources = { ...sources(s, true), enables: (scope): Record<string, { hash: string }> => (scope === s.user ? { "notes-plugin": { hash } } : {}), plugin: checkPlugin };
    await expect(open(s, folders)).rejects.toThrow(/requires "notes\/hello\.md" to fill a slot, and no slot in this app reads it/);
  });
});
