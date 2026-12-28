/**
 * Goal check for `goal.md` beside this file — removing a worktree through the
 * host takes the agent state Cursor and Claude Code kept for its path, and no
 * other path's.
 *
 * Real path: the workspace package's local host over a scratch repository,
 * its worktrees made by `provision` as an app makes them, removed by
 * `host.remove` with the vendors' removers registered as the apps register
 * them, and once through the real `fsdev worktrees --remove`. Every run keeps
 * its state under a scratch `HOME`, never this account's. Three legs:
 *
 * - **s** model-free: stores seeded where the installed SDKs name them.
 * - **cu** a real one-turn Cursor run in a deep worktree (through the short
 *   link) and one in a neighbour.
 * - **cc** real one-turn Claude Code runs in a lone worktree, and in two whose
 *   paths differ only by `/` against `-`, so they share one project folder.
 *
 * Every verdict reads the vendors' folders on disk, never the hook's report
 * alone.
 *
 * Built on the goal DSL: legs s, cu and cc, each verdict its own tag. The
 * control is declared on the goal; it must redden exactly its tags among the
 * legs that run, and changes the host, which is built as this file loads, so
 * it reads `GOAL_CONTROL` there.
 *
 * Run:      CURSOR_API_KEY=… CLAUDE_CODE_API_KEY=… pnpm tsx goals/workspace/removal-takes-agent-state/run.mts
 *           GOAL_LEGS=s for the model-free leg alone
 * Control:  GOAL_CONTROL=no-hooks (no removers registered: must FAIL every store-removed and shared-named leg)
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { claudeCodeStateRemover } from "@flow-state-dev/claude-code";
import { cursorStateRemover } from "@flow-state-dev/cursor";
import { Agent, getDefaultSdkStateRoot } from "@cursor/sdk";
import { localWorkspaceHost, type RemovedWorktree, type WorkspaceHost } from "@flow-state-dev/workspace";
import { loadFixture } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { cursorShortLink, cursorWorkingDirectory } from "../../../packages/cursor/src/workspace-alias.ts";

interface Fixture {
  cursorModel: string;
  claudeModel: string;
  deepSegments: number;
  deepSegmentLength: number;
  task: string;
}
const fixture = loadFixture<Fixture>(import.meta.url);

/** The control the host is built under; the goal refuses a name it doesn't declare. */
const CONTROL = process.env.GOAL_CONTROL ?? "";
/** The tags the control must redden, of the legs that run. */
const EXPECTED: Record<string, string[]> = {
  "no-hooks": ["cc:shared-named", "cc:store-removed", "cu:link-removed", "cu:store-removed", "s:link-removed", "s:shared-named", "s:store-removed"],
};
const LEGS = new Set((process.env.GOAL_LEGS ?? "s,cu,cc").split(","));
if ((process.env.CLAUDE_CODE_API_KEY ?? "") === "" && (process.env.MY_ANTHROPIC_API_KEY ?? "") !== "") {
  process.env.CLAUDE_CODE_API_KEY = process.env.MY_ANTHROPIC_API_KEY;
}

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const TURN_MS = 300_000;
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.email=goal@example.com", "-c", "user.name=goal", ...args], { cwd, encoding: "utf8", timeout: 30_000 }).trim();
const tmp = (label: string) => realpathSync(mkdtempSync(join(tmpdir(), `fsd-goal-agent-state-${label}-`)));
const flat = (path: string) => path.replace(/[^a-zA-Z0-9]/g, "-");

// ---- one repository, one host root, and the scratch home every run keeps its state under ----
const repo = join(tmp("repo"), "repo");
mkdirSync(repo);
git(repo, "init", "-q", "-b", "main");
writeFileSync(join(repo, "README.md"), "agent state goal\n");
git(repo, "add", ".");
git(repo, "commit", "-qm", "init");
const root = tmp("root");
const home = tmp("home");
const serverHome = process.env.HOME;

const host: WorkspaceHost = localWorkspaceHost({
  root,
  remotes: { allow: [] },
  localRepositories: [repo],
  source: () => ({ kind: "repo", repo }),
  ...(CONTROL === "no-hooks" ? {} : { onRemoved: [cursorStateRemover({ env: { HOME: home } }), claudeCodeStateRemover({ env: { HOME: home } })] }),
});
const provision = async (...place: string[]) => (await host.provision({ kind: "repo", repo }, { place, branch: `fsd/${place.map((segment) => segment.slice(0, 12)).join("_")}` })).cwd;
const deepPlace = (leg: string) => [leg, ...Array.from({ length: fixture.deepSegments }, (_, i) => `${i}`.padEnd(fixture.deepSegmentLength, "d"))];

/** Where Cursor's SDK keeps `workspace`'s store under the scratch home: the SDK's own answer, never a rule copied here. */
function cursorStore(workspace: string): string {
  process.env.HOME = home;
  try {
    return getDefaultSdkStateRoot(workspace);
  } finally {
    process.env.HOME = serverHome;
  }
}
const cursorTranscripts = (workspace: string) => join(dirname(dirname(cursorStore(workspace))), "agent-transcripts");
const claudeFolder = (path: string) => join(home, ".claude", "projects", flat(path));

/** The ids of the agents Cursor's store for `workspace` holds transcripts for. */
function cursorAgentIds(workspace: string): string[] {
  const agents = join(cursorStore(workspace), "agents");
  const transcripts = cursorTranscripts(workspace);
  if (!existsSync(agents) || !existsSync(transcripts)) return [];
  const hashed = new Set(readdirSync(agents));
  return readdirSync(transcripts).filter((id) => hashed.has(`agent-${createHash("sha256").update(id).digest("hex")}`));
}

/** Commit what a run wrote, so the removal isn't refused for uncommitted work. */
function commitAll(cwd: string): void {
  git(cwd, "add", "-A");
  git(cwd, "commit", "-qm", "the run's work", "--allow-empty");
}

const isLink = (path: string) => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

/** One real Cursor turn in `cwd`, through the short link a deep path needs, with the scratch home. */
async function cursorTurn(cwd: string): Promise<string> {
  const handed = await cursorWorkingDirectory(cwd);
  process.env.HOME = home;
  try {
    const agent = await Agent.create({ apiKey: process.env.CURSOR_API_KEY, model: { id: fixture.cursorModel }, local: { cwd: handed } } as Parameters<typeof Agent.create>[0]);
    const run = await agent.send(fixture.task);
    await Promise.race([run.wait(), new Promise((_, reject) => setTimeout(() => reject(new Error("Cursor turn timed out")), TURN_MS))]);
  } finally {
    process.env.HOME = serverHome;
  }
  return handed;
}

/** One real Claude Code turn in `cwd`, with the scratch home. */
async function claudeTurn(cwd: string): Promise<void> {
  const env: Record<string, string | undefined> = { HOME: home, IS_SANDBOX: "1" };
  for (const name of ["PATH", "USER", "TMPDIR", "ANTHROPIC_BASE_URL", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"]) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  // The Agent SDK's own query, so Claude Code's key goes in the name its program reads.
  if (process.env.CLAUDE_CODE_API_KEY) env.ANTHROPIC_API_KEY = process.env.CLAUDE_CODE_API_KEY;
  for await (const message of query({
    prompt: fixture.task,
    options: { cwd, model: fixture.claudeModel, permissionMode: "acceptEdits", allowedTools: ["Write", "Read"], env, maxTurns: 4 },
  })) {
    if (message.type === "result" && message.subtype !== "success") throw new Error(`Claude Code turn ended ${message.subtype}`);
  }
}

/** Whether a worktree's removal named `path` among what it left behind. */
const named = (removed: RemovedWorktree, path: string) => removed.leftBehind.some((left) => left.path === path);

await goal("workspace › removing a worktree takes the agent state its harnesses kept for its path", { model: `${fixture.cursorModel} (cu), ${fixture.claudeModel} (cc); s is model-free` })
  // No removers registered: every store-removed and shared-named tag of the legs that run.
  .control("no-hooks", { mustFail: EXPECTED["no-hooks"]!.filter((tag) => LEGS.has(tag.split(":")[0]!)) })
  .leg("s", "seeded stores, where the SDKs name them", async ({ control, check, evidence }) => {
    const removed = await provision("s", "a", "b");
    const neighbour = await provision("s", "a-b");
    const deep = await provision(...deepPlace("s"));
    const shared = await provision("s", "shared");
    const seedCursor = (workspace: string, id: string) => {
      mkdirSync(join(cursorStore(workspace), "agents", `agent-${createHash("sha256").update(id).digest("hex")}`), { recursive: true });
      writeFileSync(join(cursorStore(workspace), "index.db"), "seeded");
      mkdirSync(join(cursorTranscripts(workspace), id), { recursive: true });
      writeFileSync(join(cursorTranscripts(workspace), id, `${id}.jsonl`), "{}\n");
    };
    const seedClaude = (folderOf: string, session: string, cwd: string) => {
      mkdirSync(claudeFolder(folderOf), { recursive: true });
      writeFileSync(join(claudeFolder(folderOf), `${session}.jsonl`), `${JSON.stringify({ type: "user", cwd, sessionId: session })}\n`);
    };
    seedCursor(removed, "agent-s-removed");
    seedCursor(neighbour, "agent-s-neighbour");
    const link = await cursorWorkingDirectory(deep);
    seedCursor(link, "agent-s-deep");
    seedClaude(removed, "s-removed", removed);
    // a-b's Claude Code folder would be a/b's own (the names collide): the shared worktree stands for that case.
    // Another path that flattens to the same name wrote into the same folder.
    seedClaude(shared, "s-shared", shared);
    seedClaude(shared, "s-lookalike", `${dirname(shared)}-shared`);

    await host.remove!({ cwd: removed });
    const sharedRemoval = await host.remove!({ cwd: shared });
    if (control === "") {
      // The deep one through the real command, which registers the removers itself, under the scratch home.
      const cli = spawnSync(join(REPO_ROOT, "node_modules/.bin/tsx"), [join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts"), "worktrees", root, "--remove", deep, "--repo", repo], {
        encoding: "utf8",
        timeout: 120_000,
        env: { ...process.env, HOME: home },
      });
      check("cli", cli.status === 0, `exit ${cli.status}\n${cli.stdout}${cli.stderr}`);
    } else {
      await host.remove!({ cwd: deep });
    }

    check("worktrees-gone", ![removed, shared, deep].some(existsSync), "a removed worktree is still on disk");
    check(
      "store-removed",
      !existsSync(cursorStore(removed)) && !existsSync(join(cursorTranscripts(removed), "agent-s-removed")) && !existsSync(join(claudeFolder(removed), "s-removed.jsonl")),
      `Cursor store ${existsSync(cursorStore(removed))}, Cursor transcript ${existsSync(join(cursorTranscripts(removed), "agent-s-removed"))}, Claude Code folder ${existsSync(claudeFolder(removed))}`,
    );
    check("link-removed", !existsSync(cursorStore(link)) && !isLink(link), `the short link's store ${existsSync(cursorStore(link))}, the link ${isLink(link)}`);
    check(
      "neighbour-kept",
      existsSync(join(cursorStore(neighbour), "index.db")) && existsSync(join(cursorTranscripts(neighbour), "agent-s-neighbour")),
      "a path differing only by / against - lost its state",
    );
    check(
      "shared-named",
      named(sharedRemoval, claudeFolder(shared)) && existsSync(join(claudeFolder(shared), "s-lookalike.jsonl")),
      `left behind ${JSON.stringify(sharedRemoval.leftBehind)}, lookalike's transcript ${existsSync(join(claudeFolder(shared), "s-lookalike.jsonl"))}`,
    );
    evidence("seeded stores for a/b, the deep path's link, and the shared folder taken or named; a-b's intact");
  })
  .leg("cu", "a real Cursor turn's store and transcripts go with its worktree; the neighbour's stay", async ({ check, fail, evidence }) => {
    if ((process.env.CURSOR_API_KEY ?? "") === "") {
      fail("blocked", "no CURSOR_API_KEY");
    } else {
      const deep = await provision(...deepPlace("cu"));
      const neighbour = await provision("cu", "near");
      const link = await cursorTurn(deep);
      await cursorTurn(neighbour);
      const ran = existsSync(join(deep, "hello.txt")) && existsSync(cursorStore(link)) && cursorAgentIds(link).length > 0 && link !== deep;
      check("ran", ran, `hello.txt ${existsSync(join(deep, "hello.txt"))}, store ${existsSync(cursorStore(link))}, through a link ${link !== deep}`);
      const ids = cursorAgentIds(link);
      commitAll(deep);
      await host.remove!({ cwd: deep });
      check(
        "store-removed",
        ran && !existsSync(cursorStore(link)) && ids.every((id) => !existsSync(join(cursorTranscripts(link), id))),
        `store ${existsSync(cursorStore(link))}, transcripts ${ids.filter((id) => existsSync(join(cursorTranscripts(link), id)))}`,
      );
      check("link-removed", ran && !isLink(link), `the link ${link} is still there`);
      check("neighbour-kept", existsSync(cursorStore(neighbour)) && cursorAgentIds(neighbour).length > 0, "the neighbour's Cursor store is gone");
      evidence(`a real Cursor turn's store under ${(await cursorShortLink(deep)) === link ? "the short link" : "?"} and its transcripts gone; the neighbour's kept`);
    }
  })
  .leg("cc", "a real Claude Code run's project folder goes with its worktree; a shared one is kept and named", async ({ check, fail, evidence }) => {
    if ((process.env.CLAUDE_CODE_API_KEY ?? "") === "") {
      fail("blocked", "no CLAUDE_CODE_API_KEY (or MY_ANTHROPIC_API_KEY)");
    } else {
      const solo = await provision("cc", "solo");
      const slash = await provision("cc", "a", "b");
      const dash = await provision("cc", "a-b");
      for (const cwd of [solo, slash, dash]) await claudeTurn(cwd);
      const transcriptsOf = (cwd: string) =>
        existsSync(claudeFolder(cwd))
          ? readdirSync(claudeFolder(cwd)).filter((name) => name.endsWith(".jsonl") && readFileSync(join(claudeFolder(cwd), name), "utf8").includes(`"cwd":${JSON.stringify(cwd)}`))
          : [];
      const ran = existsSync(join(solo, "hello.txt")) && transcriptsOf(solo).length > 0 && transcriptsOf(slash).length > 0 && transcriptsOf(dash).length > 0;
      check("ran", ran, `hello.txt ${existsSync(join(solo, "hello.txt"))}, transcripts ${transcriptsOf(solo).length}/${transcriptsOf(slash).length}/${transcriptsOf(dash).length}`);
      // a/b and a-b wrote into one folder: its name can't tell them apart.
      check("one-folder", claudeFolder(slash) === claudeFolder(dash), "the two paths got different folders");
      for (const cwd of [solo, slash]) commitAll(cwd);
      await host.remove!({ cwd: solo });
      const slashRemoval = await host.remove!({ cwd: slash });
      check("store-removed", ran && !existsSync(claudeFolder(solo)), `the lone worktree's folder ${claudeFolder(solo)} is still there`);
      check(
        "shared-named",
        named(slashRemoval, claudeFolder(slash)),
        `left behind ${JSON.stringify(slashRemoval.leftBehind)}`,
      );
      check("neighbour-kept", transcriptsOf(dash).length > 0, "a-b's transcripts are gone");
      evidence("a real lone run's project folder gone; the folder a/b shares with a-b kept and named");
    }
  })
  .run();
