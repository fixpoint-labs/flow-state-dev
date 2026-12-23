/**
 * Goal check (FIX-3172): one workforce kit reads its workers, teams, skills,
 * packages, documents and references from every folder in scope, a stray
 * file is a report line, and the folder code is smaller than before.
 *
 * Model-free: every leg runs `fsdev run` against the fixture app, with no
 * terminal, and reads what the running app serves (the roster off the
 * installation the kit hired), its exit code and stderr. Never a reader.
 *
 * Built on the goal DSL: setup picks the checkout and copies the fixture
 * config into it (its teardown deferred), then legs a, b and c.
 *
 * Run: pnpm tsx goals/kits/one-kit-reads-many-folders/run.mts
 * Control: GOAL_CONTROL=main runs legs a and b on today's `main` (a fresh
 *   checkout of GOAL_MAIN_REF, default origin/main, with its own install).
 *   Must fail a:roster (one scope read) and b:stray (a refused start).
 * `--list` prints the legs and the tags the control must turn red.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT, readCapture } from "../../lib/index.mts";
import { goal, here } from "../../lib/goal.mts";

/** The checkout the legs run in: this one, or under the control a fresh one of main with its own install. */
function checkout(control: string, tmp: string): string {
  if (control !== "main") return REPO_ROOT;
  const at = join(tmp, "main");
  if (!existsSync(join(at, "node_modules"))) {
    rmSync(at, { recursive: true, force: true });
    execFileSync("git", ["-C", REPO_ROOT, "worktree", "add", "--detach", at, process.env.GOAL_MAIN_REF ?? "origin/main"], { stdio: "ignore" });
    execFileSync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: at, stdio: "ignore" });
  }
  return at;
}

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
function scopes(tmp: string, leg: string, user: Record<string, string>, app: Record<string, string>): { user: string; app: string } {
  const root = join(tmp, leg);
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

/** `fsdev run probe roster` over two scopes, from the checkout `repo`, with no terminal. */
function run(repo: string, config: string, tmp: string, name: string, folders: { user: string; app: string }): { status: number; roster?: Roster; stderr: string } {
  const capture = join(tmp, `${name}.json`);
  const ran = spawnSync(join(repo, "packages/fsdev/node_modules/.bin/tsx"), [join(repo, "packages/fsdev/bin/fsdev.ts"), "run", "probe", "roster", "--input", "{}", "--config", config, "--capture", capture], {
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

const byId = (roster: Roster | undefined) => new Map((roster?.workers ?? []).map((entry) => [entry.id, entry]));

await goal("kits › one kit reads many folders", { model: "n/a", issue: "FIX-3172" })
  // Legs a and b on today's `main`, in a fresh checkout with its own install. The user's scout is
  // never read there, so its skills go red with the roster.
  .control("main", { mustFail: ["a:roster", "b:stray"], alsoRed: ["a:skills"], legs: ["a", "b"] })
  .setup(({ control, scratch, defer }) => {
    const repo = checkout(control, scratch);
    // The fixture runs inside the checkout's own goals/, so its imports resolve to that checkout's packages.
    const config = join(repo, "goals", ".one-kit-fixture", "fsdev.config.mts");
    mkdirSync(join(config, ".."), { recursive: true });
    cpSync(here(import.meta.url, "fixture", "fsdev.config.mts"), config);
    if (control === "main") defer(() => execFileSync("git", ["-C", REPO_ROOT, "worktree", "remove", "--force", repo], { stdio: "ignore" }));
    else defer(() => rmSync(join(config, ".."), { recursive: true, force: true }));
    return {
      scopes: (leg: string, user: Record<string, string>, app: Record<string, string>) => scopes(scratch, leg, user, app),
      run: (name: string, folders: { user: string; app: string }) => run(repo, config, scratch, name, folders),
    };
  })
  .leg("a", "a worker in the user's folder, a team in the app's, and one worker name in both: one roster", ({ control, scopes, run, check, fail, over, evidence }) => {
    const a = run("a", scopes("a", { "org/workers/scout/WORKER.md": worker("the user's scout"), "org/workers/scout/skills/map/SKILL.md": skill("map"), "teams/eng/workers/lead/WORKER.md": worker("the user's lead") }, {}));
    const workers = byId(a.roster);
    over("roster · workers served", [...workers.keys()]);
    if (a.status !== 0) fail("roster", `the app did not start (exit ${a.status}): ${a.stderr.slice(-500)}`);
    else if (!workers.has("scout") || !workers.has("eng.lead")) fail("roster", `both scopes' workers should be served, got ${JSON.stringify([...workers.keys()])}`);
    else if (check("roster", workers.get("eng.lead")!.description === "the repo's lead", `on a shared name the app's folder should win, got "${workers.get("eng.lead")!.description}"`)) {
      evidence(`roster: ${JSON.stringify([...workers.keys()])}, eng.lead is "${workers.get("eng.lead")!.description}"`);
    }
    // a:skills · each worker's skills come from its own scope.
    const scout = workers.get("scout");
    const lead = workers.get("eng.lead");
    if (a.status === 0) {
      if (
        check(
          "skills",
          JSON.stringify(scout?.skills) === JSON.stringify(["map"]) && JSON.stringify(lead?.skills) === JSON.stringify(["review"]),
          `scout should hold [map] and eng.lead [review], got ${JSON.stringify(scout?.skills)} and ${JSON.stringify(lead?.skills)}`,
        )
      ) evidence(`skills: scout ${JSON.stringify(scout!.skills)}, eng.lead ${JSON.stringify(lead!.skills)}`);
      // The app's team, package, document and reference reach its worker.
      if (
        check(
          "folder",
          lead?.team === "Ship small.\n" && lead.packages.includes("org/packages/house") && ["handbook", "style"].every((ref) => a.roster!.documents.includes(ref)),
          `eng.lead should carry its team, the org package and both documents, got ${JSON.stringify({ lead, documents: a.roster!.documents })}`,
        )
      ) evidence(`folder: team, package ${JSON.stringify(lead!.packages)}, documents ${JSON.stringify(a.roster!.documents)}`);
    }

    // a:moved · the same worker, moved from the user's folder to the app's, with its skill.
    if (control !== "main") {
      const moved = run("a-moved", scopes("a-moved", {}, { "org/workers/scout/WORKER.md": worker("the moved scout"), "org/workers/scout/skills/map/SKILL.md": skill("map") }));
      const scoutMoved = byId(moved.roster).get("scout");
      if (
        check(
          "moved",
          moved.status === 0 && scoutMoved?.description === "the moved scout" && JSON.stringify(scoutMoved.skills) === JSON.stringify(["map"]),
          `scout from the app's folder should hold [map], got ${JSON.stringify(scoutMoved)} (exit ${moved.status}) ${moved.stderr.slice(-300)}`,
        )
      ) evidence(`moved: scout "${scoutMoved!.description}" ${JSON.stringify(scoutMoved!.skills)}`);
    }
  })
  .leg("b", "a stray file in a team's folder: the app starts, and stderr lists it under its folder", ({ scopes, run, fail, check, evidence }) => {
    const bScopes = scopes("b", {}, { "teams/eng/notes.txt": "an author's note\n" });
    const b = run("b", bScopes);
    const stray = new RegExp(`no slot reads 1 file in ${join(bScopes.app, "workforce", "teams", "eng").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: notes\\.txt`);
    if (b.status !== 0) fail("stray", `the app should start beside a stray file (exit ${b.status}): ${b.stderr.slice(-500)}`);
    else if (!stray.test(b.stderr)) fail("stray", `stderr should list notes.txt under teams/eng: ${b.stderr.slice(-500)}`);
    else if (check("stray", !/server\.ts|README\.md/.test(b.stderr), `the rest of the app was walked: ${b.stderr.slice(-500)}`)) {
      evidence(`stray: started, "${b.stderr.match(stray)![0]}"`);
    }
  })
  .leg("c", "every published shape loads or is named, on the kit's real read", ({ check, evidence }) => {
    const c = spawnSync("pnpm", ["vitest", "run", "test/published-tree-surface.test.ts"], { cwd: join(REPO_ROOT, "packages/workforce"), encoding: "utf8" });
    if (check("published", c.status === 0, `published-tree-surface.test.ts failed: ${`${c.stdout}${c.stderr}`.slice(-600)}`)) {
      evidence(`published: ${(c.stdout.match(/Tests\s+\d+ passed[^\n]*/) ?? ["passed"])[0].trim()}`);
    }

    const counted = measure();
    evidence(`measure (ER-4): ${counted.frozen} on the frozen list, ${counted.withKits} with kits.ts; baseline 4,032 on d3c23f73e`);
  })
  .run();
