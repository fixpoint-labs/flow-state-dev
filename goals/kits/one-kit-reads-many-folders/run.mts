/**
 * Goal check (FIX-3172): one workforce kit reads its workers, teams, skills,
 * packages, documents and references from every folder in scope, a stray
 * file is a report line, and the folder code is smaller than before.
 *
 * Model-free: every leg runs `fsdev run` against the fixture app, with no
 * terminal, and reads what the running app serves (the roster off the
 * installation the kit hired), its exit code and stderr. Never a reader.
 *
 * Run: pnpm tsx goals/kits/one-kit-reads-many-folders/run.mts
 * Control: GOAL_CONTROL=main runs legs a and b on today's `main` (a fresh
 *   checkout of GOAL_MAIN_REF, default origin/main, with its own install).
 *   Must fail a:roster (one scope read) and b:stray (a refused start).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { REPO_ROOT, goalTmpDir, readCapture, runGoal } from "../../lib/index.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const TMP = goalTmpDir("kits-one-kit-reads-many-folders");
const control = process.env.GOAL_CONTROL;
if (control !== undefined && control !== "main") throw new Error(`setup: unknown GOAL_CONTROL "${control}"; known: main`);

/** The checkout the legs run in: this one, or under the control a fresh one of main with its own install. */
function checkout(): string {
  if (control !== "main") return REPO_ROOT;
  const at = join(TMP, "main");
  if (!existsSync(join(at, "node_modules"))) {
    rmSync(at, { recursive: true, force: true });
    execFileSync("git", ["-C", REPO_ROOT, "worktree", "add", "--detach", at, process.env.GOAL_MAIN_REF ?? "origin/main"], { stdio: "ignore" });
    execFileSync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: at, stdio: "ignore" });
  }
  return at;
}
const REPO = checkout();
// The fixture runs inside the checkout's own goals/, so its imports resolve to that checkout's packages.
const CONFIG = join(REPO, "goals", ".one-kit-fixture", "fsdev.config.mts");
mkdirSync(join(CONFIG, ".."), { recursive: true });
cpSync(join(HERE, "fixture", "fsdev.config.mts"), CONFIG);

/** Files under `dir`, by slash path. */
function write(dir: string, files: Record<string, string>): void {
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
}

const worker = (description: string) => `---\ndescription: ${description}\n---\nYou are ${description}.\n`;
const skill = (name: string) => `---\nname: ${name}\ndescription: The ${name} skill.\n---\n\nDo ${name}.\n`;
const doc = (description: string) => `---\ndescription: ${description}\n---\n\n${description}.\n`;

/** The user's `.flow-state/` and the app's folder for one leg; `app` and `user` add or replace files under each `workforce/`. */
function scopes(leg: string, user: Record<string, string>, app: Record<string, string>): { user: string; app: string } {
  const root = join(TMP, leg);
  rmSync(root, { recursive: true, force: true });
  const userDir = join(root, "home", ".flow-state");
  const appDir = join(root, "app");
  write(join(userDir, "workforce"), user);
  write(join(appDir, "workforce"), {
    "teams/eng/TEAM.md": "---\ndescription: Engineering.\n---\nShip small.\n",
    "teams/eng/workers/lead/WORKER.md": worker("the repo's lead"),
    "teams/eng/skills/review/SKILL.md": skill("review"),
    "org/packages/house/PACKAGE.md": doc("House style"),
    "org/resources/handbook.md": doc("The handbook"),
    "org/references/style.md": doc("The style guide"),
    ...app,
  });
  // The rest of the app: never walked, so never reported.
  write(appDir, { "src/server.ts": "export {};\n", "README.md": "the app\n" });
  return { user: userDir, app: appDir };
}

interface Roster {
  workers: Array<{ id: string; description: string; skills: string[]; packages: string[]; team: string | null }>;
  documents: string[];
}

/** `fsdev run probe roster` over two scopes, from the checkout, with no terminal. */
function run(name: string, folders: { user: string; app: string }): { status: number; roster?: Roster; stderr: string } {
  const capture = join(TMP, `${name}.json`);
  const ran = spawnSync(join(REPO, "packages/fsdev/node_modules/.bin/tsx"), [join(REPO, "packages/fsdev/bin/fsdev.ts"), "run", "probe", "roster", "--input", "{}", "--config", CONFIG, "--capture", capture], {
    // From the app's folder: before kits named their files, a kit's folder resolved against it.
    cwd: folders.app,
    env: { ...process.env, GOAL_USER: folders.user, GOAL_APP: folders.app },
    encoding: "utf8",
  });
  const status = ran.status ?? 1;
  return { status, ...(status === 0 ? { roster: readCapture(capture).result.output as Roster } : {}), stderr: `${ran.stderr ?? ""}${ran.stdout ?? ""}` };
}

/** The lead measure (FIX-3166 ER-4): the frozen list, and with `engine/src/flowstate/kits.ts` added. */
function measure(): { frozen: number; withKits: number } {
  const listed = execFileSync("git", ["-C", REPO_ROOT, "ls-files", "packages/workforce/src/loader/*.ts", "packages/orchestration/src/skills/read-directory.ts", "packages/engine/src/folder/*.ts", "packages/core/src/kit/*.ts"], { encoding: "utf8" })
    .split("\n")
    .filter((file) => file !== "" && !file.endsWith(".test.ts"));
  const lines = (files: string[]) => files.reduce((sum, file) => sum + execFileSync("wc", ["-l", join(REPO_ROOT, file)], { encoding: "utf8" }).trim().split(/\s+/).map(Number)[0]!, 0);
  return { frozen: lines(listed), withKits: lines([...listed, "packages/engine/src/flowstate/kits.ts"]) };
}

await runGoal((failures, tell) => {
  const evidence: string[] = [];
  const byId = (roster: Roster | undefined) => new Map((roster?.workers ?? []).map((entry) => [entry.id, entry]));

  // a · a worker in the user's folder, a team in the app's, and one worker name in both: one roster.
  const a = run("a", scopes("a", { "org/workers/scout/WORKER.md": worker("the user's scout"), "org/workers/scout/skills/map/SKILL.md": skill("map"), "teams/eng/workers/lead/WORKER.md": worker("the user's lead") }, {}));
  const workers = byId(a.roster);
  tell.over("a:roster · workers served", [...workers.keys()]);
  if (a.status !== 0) failures.push(`a:roster · the app did not start (exit ${a.status}): ${a.stderr.slice(-500)}`);
  else if (!workers.has("scout") || !workers.has("eng.lead")) failures.push(`a:roster · both scopes' workers should be served, got ${JSON.stringify([...workers.keys()])}`);
  else if (workers.get("eng.lead")!.description !== "the repo's lead") failures.push(`a:roster · on a shared name the app's folder should win, got "${workers.get("eng.lead")!.description}"`);
  else evidence.push(`a:roster: ${JSON.stringify([...workers.keys()])}, eng.lead is "${workers.get("eng.lead")!.description}"`);
  // a:skills · each worker's skills come from its own scope.
  const scout = workers.get("scout");
  const lead = workers.get("eng.lead");
  if (a.status === 0) {
    if (JSON.stringify(scout?.skills) !== JSON.stringify(["map"]) || JSON.stringify(lead?.skills) !== JSON.stringify(["review"])) {
      failures.push(`a:skills · scout should hold [map] and eng.lead [review], got ${JSON.stringify(scout?.skills)} and ${JSON.stringify(lead?.skills)}`);
    } else evidence.push(`a:skills: scout ${JSON.stringify(scout!.skills)}, eng.lead ${JSON.stringify(lead!.skills)}`);
    // The app's team, package, document and reference reach its worker.
    if (lead?.team !== "Ship small.\n" || !lead.packages.includes("org/packages/house") || !["handbook", "style"].every((ref) => a.roster!.documents.includes(ref))) {
      failures.push(`a:folder · eng.lead should carry its team, the org package and both documents, got ${JSON.stringify({ lead, documents: a.roster!.documents })}`);
    } else evidence.push(`a:folder: team, package ${JSON.stringify(lead.packages)}, documents ${JSON.stringify(a.roster!.documents)}`);
  }

  // a:moved · the same worker, moved from the user's folder to the app's, with its skill.
  if (control !== "main") {
    const moved = run("a-moved", scopes("a-moved", {}, { "org/workers/scout/WORKER.md": worker("the moved scout"), "org/workers/scout/skills/map/SKILL.md": skill("map") }));
    const scoutMoved = byId(moved.roster).get("scout");
    if (moved.status !== 0 || scoutMoved?.description !== "the moved scout" || JSON.stringify(scoutMoved.skills) !== JSON.stringify(["map"])) {
      failures.push(`a:moved · scout from the app's folder should hold [map], got ${JSON.stringify(scoutMoved)} (exit ${moved.status}) ${moved.stderr.slice(-300)}`);
    } else evidence.push(`a:moved: scout "${scoutMoved.description}" ${JSON.stringify(scoutMoved.skills)}`);
  }

  // b · a stray file in a team's folder: the app starts, and stderr lists it under its folder.
  const bScopes = scopes("b", {}, { "teams/eng/notes.txt": "an author's note\n" });
  const b = run("b", bScopes);
  const stray = new RegExp(`no slot reads 1 file in ${join(bScopes.app, "workforce", "teams", "eng").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: notes\\.txt`);
  if (b.status !== 0) failures.push(`b:stray · the app should start beside a stray file (exit ${b.status}): ${b.stderr.slice(-500)}`);
  else if (!stray.test(b.stderr)) failures.push(`b:stray · stderr should list notes.txt under teams/eng: ${b.stderr.slice(-500)}`);
  else if (/server\.ts|README\.md/.test(b.stderr)) failures.push(`b:stray · the rest of the app was walked: ${b.stderr.slice(-500)}`);
  else evidence.push(`b:stray: started, "${b.stderr.match(stray)![0]}"`);

  if (control !== "main") {
    // c · every published shape loads or is named, on the kit's real read.
    const c = spawnSync("pnpm", ["vitest", "run", "test/published-tree-surface.test.ts"], { cwd: join(REPO_ROOT, "packages/workforce"), encoding: "utf8" });
    if (c.status !== 0) failures.push(`c:published · published-tree-surface.test.ts failed: ${`${c.stdout}${c.stderr}`.slice(-600)}`);
    else evidence.push(`c:published: ${(c.stdout.match(/Tests\s+\d+ passed[^\n]*/) ?? ["passed"])[0].trim()}`);

    const counted = measure();
    evidence.push(`measure (ER-4): ${counted.frozen} on the frozen list, ${counted.withKits} with kits.ts; baseline 4,032 on d3c23f73e`);
  }

  if (control === "main") execFileSync("git", ["-C", REPO_ROOT, "worktree", "remove", "--force", REPO], { stdio: "ignore" });
  else rmSync(join(CONFIG, ".."), { recursive: true, force: true });
  return { failures, evidence: evidence.join("\n") };
});
