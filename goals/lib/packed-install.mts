/**
 * A release, installed the way someone outside this repository installs it:
 * every publishable package built and packed as a release packs it, and the
 * tarballs npm-installed into an empty project outside the workspace. Shared by
 * the goals that run an installed command (Shift Manager's, Workstation').
 */
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { REPO_ROOT } from "./paths.mts";

/** Run `cmd` in `cwd`; its stdout, or a throw with the tail of its output. */
function sh(cmd: string, args: string[], cwd: string): string {
  const result = spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (${result.status}):\n${`${result.stderr}${result.stdout}`.slice(-2000)}`);
  return result.stdout;
}

/**
 * Build what a release ships (`pnpm release:build`), pack every publishable package, and
 * npm-install the tarballs, with `extra` (plain npm specs), into an empty project at
 * `scratch/project`. `GOAL_PREBUILT=1` skips the release build and packs what is already built,
 * for a host where the release build can't run (a git worktree, where Turborepo can't spawn). It
 * builds nothing: run each package's `build` script, and the DevTool's assets, yourself before
 * the run, or a stale `dist/` is what gets installed.
 *
 * @returns The project's folder, and the package folders that were packed.
 */
export function installPackedRelease(scratch: string, extra: readonly string[] = []): { project: string; packed: string[] } {
  if (process.env.GOAL_PREBUILT !== "1") sh("pnpm", ["release:build"], REPO_ROOT);
  const tarballs = join(scratch, "tarballs");
  const packed: string[] = [];
  for (const dir of readdirSync(join(REPO_ROOT, "packages"))) {
    const manifest = join(REPO_ROOT, "packages", dir, "package.json");
    if (!existsSync(manifest) || (JSON.parse(readFileSync(manifest, "utf8")) as { private?: boolean }).private === true) continue;
    sh("pnpm", ["--dir", join(REPO_ROOT, "packages", dir), "pack", "--pack-destination", tarballs], REPO_ROOT);
    packed.push(dir);
  }
  if (packed.length === 0) throw new Error(`no publishable package was packed from ${join(REPO_ROOT, "packages")}`);
  const project = join(scratch, "project");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, "package.json"), JSON.stringify({ name: "my-lab", private: true, type: "module" }, null, 2));
  const files = readdirSync(tarballs).map((f) => join(tarballs, f));
  sh("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error", ...files, ...extra], project);
  return { project, packed };
}

/** Anti-game: every installed `@flow-state-dev/*` package is a real directory inside the project. The problems, one per package. */
export function installedNotLinked(project: string): string[] {
  const scope = join(project, "node_modules", "@flow-state-dev");
  const problems: string[] = [];
  for (const name of readdirSync(scope)) {
    const path = join(scope, name);
    if (lstatSync(path).isSymbolicLink() || !realpathSync(path).startsWith(realpathSync(project) + sep)) problems.push(`@flow-state-dev/${name} is linked from ${realpathSync(path)}`);
  }
  return problems;
}
