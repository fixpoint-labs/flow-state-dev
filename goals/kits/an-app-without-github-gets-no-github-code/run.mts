/** What this run proves is `goal.md` beside this file. */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { REPO_ROOT } from "../../lib/index.mts";
import { goal, here } from "../../lib/goal.mts";
import { installedNotLinked } from "../../lib/packed-install.mts";

const SCOPE = "@flow-state-dev/";
const CONTROL = process.env.GOAL_CONTROL === "packages-before";
/** The checkout the packages are packed from: this one, or under the control an installed checkout of the commit before. */
const SOURCE = CONTROL ? process.env.GOAL_BEFORE_CHECKOUT : REPO_ROOT;

/** The environment, without this machine's model overrides: the app declares no model. */
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("FSDEV_"))) as Record<string, string>;

function sh(cmd: string, args: string[], cwd: string): string {
  const ran = spawnSync(cmd, args, { cwd, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (ran.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (${ran.status}):\n${`${ran.stderr}${ran.stdout}`.slice(-2000)}`);
  return ran.stdout;
}

/** Every workspace package `names` need at run time, themselves included, each after what it needs: folders under `packages/`. With `peers`, what they build against too. */
function closureOf(source: string, names: readonly string[], peers = false, found: string[] = []): string[] {
  for (const name of names) {
    if (found.includes(name)) continue;
    const { dependencies = {}, peerDependencies = {} } = JSON.parse(readFileSync(join(source, "packages", name, "package.json"), "utf8")) as Record<string, Record<string, string> | undefined>;
    closureOf(source, Object.keys({ ...dependencies, ...(peers ? peerDependencies : {}) }).filter((dep) => dep.startsWith(SCOPE)).map((dep) => dep.slice(SCOPE.length)), peers, found);
    found.push(name);
  }
  return found;
}

/** Every file under `dir` that names GitHub's API. */
function callsGitHub(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(m|c)?js$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => readFileSync(file, "utf8").includes("api.github.com"));
}

await goal("kits › an app without github() gets no GitHub code", { model: "n/a", issue: "FIX-3482", ...(CONTROL ? { needs: ["GOAL_BEFORE_CHECKOUT"] } : {}) })
  // The packages from the commit before, where GitHub was part of workforce, which needed the workstreams kit for it.
  .control("packages-before", { mustFail: ["a:packages", "a:calls"], legs: ["a"] })
  .setup(({ defer, say }) => {
    // Outside the repository, so nothing resolves through its workspace.
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "fsd-goal-without-github-")));
    defer(() => rmSync(folder, { recursive: true, force: true }));
    const tarballs = join(folder, "tarballs");
    const project = join(folder, "app");
    mkdirSync(tarballs);
    cpSync(here(import.meta.url, "fixture"), project, { recursive: true });
    writeFileSync(join(project, "package.json"), JSON.stringify({ name: "an-app", private: true, type: "module" }));

    const needed = closureOf(SOURCE!, ["engine", "workforce"]);
    /** What `github` needs on top, itself included. */
    const added = CONTROL ? [] : closureOf(SOURCE!, ["github"]).filter((name) => !needed.includes(name));
    const packages = [...needed, ...added];
    if (process.env.GOAL_PREBUILT !== "1") {
      for (const name of closureOf(SOURCE!, CONTROL ? ["engine", "workforce"] : ["engine", "github"], true)) {
        say(`building ${name}`);
        sh("pnpm", ["run", "build"], join(SOURCE!, "packages", name));
      }
    }
    say(`packing ${packages.join(", ")}`);
    const tarballOf = new Map(packages.map((name) => [name, sh("pnpm", ["pack", "--pack-destination", tarballs], join(SOURCE!, "packages", name)).trim().split("\n").at(-1)!.split(sep).at(-1)!]));
    const install = (names: readonly string[], extra: readonly string[] = []) =>
      sh("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error", ...names.map((name) => join(tarballs, tarballOf.get(name)!)), ...extra], project);
    say("installing workforce into an empty folder");
    install(needed, ["zod@^3.25.76"]);

    return {
      project,
      addGitHub: () => install(added),
      /** The app's one line of JSON. */
      app(...args: string[]): { status: number | null; answer: any; stderr: string } {
        const ran = spawnSync(process.execPath, ["app.mjs", ...args], { cwd: project, env, encoding: "utf8", timeout: 60_000 });
        const line = ran.stdout.trim().split("\n").at(-1) ?? "";
        return { status: ran.status, answer: ran.status === 0 ? JSON.parse(line) : {}, stderr: ran.stderr };
      },
    };
  })
  .leg("a", "npm lists neither GitHub nor the workstreams kit, and nothing in the installed workforce calls GitHub", ({ project, check, equal, over, evidence }) => {
    const listed = sh("npm", ["ls", "--all", "--parseable"], project).split("\n");
    const ours = over("packages npm lists", listed.filter((path) => path.includes(`${sep}${SCOPE}`)).map((path) => path.split(SCOPE).at(-1)!));
    check("workforce", ours.includes("workforce"), `workforce should be installed, npm lists ${ours.join(", ")}`);
    equal("packages", ours.filter((name) => name === "github" || name === "workstreams"), [], "GitHub and workstreams, as npm lists them");
    equal("real", installedNotLinked(project), [], "packages linked from elsewhere");
    const dist = join(project, "node_modules/@flow-state-dev/workforce/dist");
    over("files in workforce", readdirSync(dist));
    equal("calls", callsGitHub(dist).map((file) => file.slice(dist.length + 1)), [], "workforce's files that name api.github.com");
    evidence(`npm lists ${[...new Set(ours)].sort().join(", ")}`);
  })
  .leg("b", "the app starts, and GitHub's webhook address answers 404", ({ app, check, equal, evidence }) => {
    const { status, answer, stderr } = app("without");
    if (!check("starts", status === 0, `the app exited ${status}: ${stderr.match(/Error: [^\n]*/)?.[0] ?? stderr.slice(-400)}`)) return;
    check("serves", (answer.flows ?? []).includes("coder"), `the app should serve its worker flow, got ${JSON.stringify(answer.flows)}`);
    equal("address", answer.status, 404, "a signed review to /api/flows/github-service/webhooks/github");
    evidence(`flows ${JSON.stringify(answer.flows)}, webhook ${answer.status}`);
  })
  .leg("d", "workforce({ github }) is refused, naming the package to install", ({ app, includes, evidence }) => {
    const { answer } = app("refused");
    includes("names", answer.refused ?? "", "install `@flow-state-dev/github`", "the refusal");
    evidence(`refused: ${answer.refused}`);
  })
  .leg("c", "with github() added, the same review lands once in the session that follows the pull request", ({ project, addGitHub, app, check, equal, evidence }) => {
    addGitHub();
    equal("real", installedNotLinked(project), [], "packages linked from elsewhere");
    // Drawn per run, so only this delivery can have put it there.
    const comment = `Please keep the old name ${randomUUID()}`;
    const { status, answer, stderr } = app("with", comment);
    if (!check("starts", status === 0, `the app exited ${status}: ${stderr.match(/Error: [^\n]*/)?.[0] ?? stderr.slice(-400)}`)) return;
    equal("accepted", answer.statuses.map((code: number) => code < 300), [true, true], `the two signed deliveries, answered ${answer.statuses}`);
    equal("once", [answer.messages, answer.carrying], [1, 1], `the session's stored messages, and those carrying the comment (follow: ${JSON.stringify(answer.followed ?? answer.error)})`);
    equal("sender", answer.from, ["service:github"], "who the message is from");
    evidence(`delivered twice (${answer.statuses}), stored ${answer.messages} message from ${answer.from}`);
  })
  .run();
