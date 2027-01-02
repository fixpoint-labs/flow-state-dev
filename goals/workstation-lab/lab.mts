/**
 * What the Workstation lab's goal checks share: Workstation served from a scratch
 * git repository as its folder (the `.flow-state/` layout, trusted with
 * `flow-state init --trust`), with a home of the run's own, and a session's
 * items read through the public client.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomInt } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import type { Page } from "playwright";
import type { PrincipalResolutionContext } from "@flow-state-dev/core/types";
import { intentFreeEnv, refuseIfAnswering, REPO_ROOT, repoPath, sleep, stopProcessGroup, type StartHostOptions } from "../lib/index.mts";

/** The package whose `flow-state` command, config and pages the lab serves. */
export const WORKSTATION_PACKAGE = repoPath("packages", "workstation");
/** The `flow-state` command, as an install runs it. */
const WORKSTATION_BIN = join(WORKSTATION_PACKAGE, "bin", "flow-state.mjs");
const FSDEV = repoPath("packages", "fsdev", "bin", "fsdev.ts");
const TSX = repoPath("node_modules", ".bin", "tsx");
export { sleep };
export type Fsd = ReturnType<typeof createClient>;
export type Item = { type: string; role?: string; requestId?: string; blockName?: string; content?: { text?: string }[] };

/** The store `flow-state start` keeps for the folder `workdir`. */
export const workstationStore = (workdir: string) => join(workdir, ".flow-state", "data", "workstation", "workstation.sqlite");

/** The `flow-state` command of another built checkout at `root`, for a control that serves it in place of this one's. */
export const workstationBinAt = (root: string) => join(root, "packages", "workstation", "bin", "flow-state.mjs");

/** The `flow-state` command of a project that npm-installed `@flow-state-dev/workstation` (`installPackedRelease`). */
export const installedWorkstationBin = (project: string) => join(project, "node_modules", "@flow-state-dev", "workstation", "bin", "flow-state.mjs");

/**
 * Make `workdir` a Workstation folder: a git repository (made empty when there is none), trusted
 * with `flow-state init --trust` under `home`. Returns the environment a process serving it runs
 * with: `home` as HOME, and `env` (its `WORKSTATION_*` pin settings, as a launch environment does).
 * `bin` is the `flow-state` command to init with, this checkout's by default.
 */
export function workstationFolder(workdir: string, home: string, env: Record<string, string> = {}, bin = WORKSTATION_BIN): Record<string, string> {
  if (!existsSync(workdir)) {
    mkdirSync(workdir, { recursive: true });
    execFileSync("git", ["init", "-q", workdir]);
  }
  mkdirSync(home, { recursive: true });
  const served = intentFreeEnv(process.env, { GOAL_CONTROL: "", NO_COLOR: "1", ...env, HOME: home });
  const init = spawnSync(process.execPath, [bin, "init", workdir, "--trust"], { env: served, encoding: "utf8", timeout: 120_000 });
  if (init.status !== 0) throw new Error(`setup: flow-state init ${workdir} --trust exited ${init.status}: ${`${init.stdout}${init.stderr}`.slice(-1000)}`);
  return served;
}

/** One edit a control makes to a copy of Workstation's source before its pages are built: the file, by its path in the package, and why. */
export type PagePatch = { file: string; from: string; to: string; why: string };

/**
 * Workstation's pages, built from a copy of its source under `scratch` with a control's `patches` applied; each patch is
 * printed with `say`. `screenAt` is a commit whose `src/` the copy takes in place of the checkout's: the screen as it was.
 */
export function buildWorkstationPages(scratch: string, patches: readonly PagePatch[] = [], say: (line: string) => void = () => undefined, screenAt?: string): string {
  const root = join(scratch, "source");
  cpSync(WORKSTATION_PACKAGE, root, { recursive: true, filter: (src) => !/[/\\](node_modules|dist|dist-client|\.flow-state)$/.test(src) });
  symlinkSync(join(WORKSTATION_PACKAGE, "node_modules"), join(root, "node_modules"));
  if (screenAt !== undefined) {
    rmSync(join(root, "src"), { recursive: true });
    execFileSync("tar", ["-x", "-C", root], { input: execFileSync("git", ["archive", `${screenAt}:packages/workstation`, "src"], { cwd: REPO_ROOT, maxBuffer: 1 << 28 }) });
    say(`control: the pages' source as of ${screenAt}`);
  }
  const tsconfig = join(root, "tsconfig.json");
  writeFileSync(tsconfig, readFileSync(tsconfig, "utf8").replace('"../../tsconfig.base.json"', JSON.stringify(join(REPO_ROOT, "tsconfig.base.json"))));
  // The build config reads its build-inputs plugin, and the repository it records, from two folders up: the checkout's.
  const viteConfig = join(root, "vite.config.ts");
  writeFileSync(
    viteConfig,
    readFileSync(viteConfig, "utf8")
      .replace('"../../scripts/build-inputs.mjs"', JSON.stringify(join(REPO_ROOT, "scripts/build-inputs.mjs")))
      .replace('fileURLToPath(new URL("../..", import.meta.url))', JSON.stringify(REPO_ROOT)),
  );
  // The stylesheet names the shared components it styles from the checkout's root: without them, dialogs draw with no layout.
  const styles = join(root, "src", "styles.css");
  writeFileSync(styles, readFileSync(styles, "utf8").replaceAll('@source "../../../packages/', `@source "${REPO_ROOT}/packages/`));
  for (const patch of patches) {
    const path = join(root, patch.file);
    const before = readFileSync(path, "utf8");
    const after = before.replace(patch.from, patch.to);
    if (after === before) throw new Error(`setup: ${patch.why}, but ${patch.file} has nothing to patch (looked for ${patch.from})`);
    writeFileSync(path, after);
    say(`control: ${patch.file}: ${patch.why}\n    - ${patch.from}\n    + ${patch.to}`);
  }
  const pages = join(scratch, "pages");
  const built = spawnSync(join(WORKSTATION_PACKAGE, "node_modules", ".bin", "vite"), ["build", "--config", viteConfig, "--outDir", pages, "--emptyOutDir", "--logLevel", "error"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, NODE_ENV: "production" },
  });
  if (built.status !== 0) throw new Error(`setup: vite build failed: ${(built.stderr || built.stdout).slice(-1500)}`);
  return pages;
}

/** `name`'s entry in the sidebar. The list it is in may be closed: both lists stay in the page. */
export const teammateEntry = (page: Page, name: string) => page.locator(`nav[aria-label="Workers"] button[data-worker="${name}"]`);

/** Show the sidebar's list `title` (*Direct Reports*, *Sessions*, or a plugin's own) from the rail. Its tab folds the panel when it is already open, so that is left alone. */
export async function pickList(page: Page, title: string): Promise<void> {
  const tab = page.getByRole("navigation", { name: "Rail" }).getByRole("button", { name: title, exact: true });
  if ((await tab.getAttribute("aria-pressed")) !== "true") await tab.click();
}

/** Open `name`'s conversation from the sidebar, picking the list it is in first when that one is closed. */
export async function openTeammate(page: Page, name: string, timeout = 60_000): Promise<void> {
  const entry = teammateEntry(page, name);
  await entry.waitFor({ state: "attached", timeout });
  const [list, open] = await entry.evaluate((el) => [el.closest("[data-sessions-sidebar]") === null ? "Direct Reports" : "Sessions", (el as HTMLElement).offsetParent !== null] as const);
  if (!open) await pickList(page, list);
  await entry.click();
}

/** Workstation served over a folder: its process, its address, its log so far, and its exit code if it exited before answering. */
export interface ServedWorkstation {
  child: ChildProcess;
  origin: string;
  log: () => string;
  exited?: number;
}

/**
 * Serve the folder `workdir` on `port` and wait until it answers: `flow-state start`, or, when the
 * goal serves pages of its own (`pages`, a patched copy) or a config of its own (`config`, which
 * opens the folder as Workstation's own does and adds in-process overrides to `workstationApp`),
 * `fsdev dev` over that config in the folder. Resolves once it answers, or with `exited` once it
 * has exited (a folder it refuses, say). `cwd` is where it runs, the folder by default: `flow-state start` names the folder, so it opens it from anywhere; `fsdev dev` opens the folder it runs in.
 * `bin` is the `flow-state` command `flow-state start` runs, this checkout's by default.
 */
export async function serveWorkstationFolder(o: { workdir: string; env: Record<string, string>; port: number; pages?: string; config?: string; log: string; cwd?: string; bin?: string }): Promise<ServedWorkstation> {
  const origin = `http://127.0.0.1:${o.port}`;
  await refuseIfAnswering(origin);
  const own = o.pages === undefined && o.config === undefined;
  const [command, args] = own
    ? [process.execPath, [o.bin ?? WORKSTATION_BIN, "start", o.workdir, "--port", String(o.port), "--no-open"]]
    : [TSX, [FSDEV, "dev", "--app", o.pages ?? join(WORKSTATION_PACKAGE, "cli", "index.ts"), "--config", o.config ?? join(WORKSTATION_PACKAGE, "fsdev.config.mts"), "--port", String(o.port), "--no-open"]];
  const cwd = o.cwd ?? o.workdir;
  let log = "";
  const child = spawn(command, args, { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"], env: o.env });
  const keep = (chunk: Buffer) => {
    log += chunk.toString();
    writeFileSync(o.log, log);
  };
  child.stdout!.on("data", keep);
  child.stderr!.on("data", keep);
  for (const until = Date.now() + 120_000; Date.now() < until; await sleep(500)) {
    if (child.exitCode !== null) return { child, origin, log: () => log, exited: child.exitCode };
    if (await fetch(`${origin}/api/flows`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false)) return { child, origin, log: () => log };
  }
  stopProcessGroup(child);
  throw new Error(`setup: Workstation did not answer on ${origin} within 120s; log tail:\n${log.slice(-2000)}`);
}

/** For a goal's `host`: `fsdev dev` in `cwd` over the goal's own `config`, on the `pages` it built. */
export const workstationDev = ({ pages, config, ...host }: { pages: string; config: string; cwd: string; env: Record<string, string>; port: number; name?: string; ready?: string }): StartHostOptions => ({
  name: "Workstation",
  command: TSX,
  args: [FSDEV, "dev", "--app", pages, "--config", config, "--port", String(host.port), "--no-open"],
  ...host,
});

/**
 * Workstation for `user` over the folder `workdir` (an empty git repository is made there when none
 * exists), its home under `dir`, so a fresh `dir` is a fresh store and trust. `env`'s `WORKSTATION_*`
 * pin settings as the launch environment does. `pages` is a built pages folder to serve in place
 * of the package's own; `port` the port (default: a random one; pass the last one to serve again
 * where an open page still looks); `config` a goal's own config over the same start hook.
 */
export async function startWorkstation(
  dir: string,
  user: string,
  env: Record<string, string>,
  workdir = join(dir, "workdir"),
  pages?: string,
  port = 46_000 + randomInt(0, 9_000),
  config?: string,
): Promise<{ child: ChildProcess; origin: string }> {
  const served = workstationFolder(workdir, join(dir, "home"), { WORKSTATION_USER: user, ...env });
  const lab = await serveWorkstationFolder({ workdir, env: served, port, ...(pages === undefined ? {} : { pages }), ...(config === undefined ? {} : { config }), log: join(dir, "server.log") });
  if (lab.exited !== undefined) throw new Error(`setup: Workstation exited (${lab.exited}); log tail:\n${lab.log().slice(-2000)}`);
  return { child: lab.child, origin: lab.origin };
}

/**
 * Two signed-in users on one lab: the lab takes every request as its own user,
 * so a goal with a second one serves a host whose `user` option is
 * {@link signedInUser}, and calls it through {@link signedInClient}, which says
 * who is calling the way a session cookie would.
 */
const SIGNED_IN = "x-user";
/** The caller a request names in {@link SIGNED_IN}, for `openWorkstation`'s `user`; `undefined` without one. */
export const signedInUser = (context: PrincipalResolutionContext) => context.request?.headers.get(SIGNED_IN) ?? undefined;
/** `userId`'s client on the lab at `baseUrl`, signed in as that user. */
export const signedInClient = (userId: string, baseUrl: string) =>
  createClient({
    userId,
    baseUrl,
    fetcher: (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set(SIGNED_IN, userId);
      return fetch(input, { ...init, headers });
    },
  });

/** A request in one of these has ended, or waits on the user; any other is still working. */
const SETTLED = new Set(["completed", "failed", "incomplete", "aborted", "interrupted", "cancelled", "suspended"]);

/** Wait until no request in any of `userId`'s sessions has been working for `quietMs`; `false` when `limitMs` passed first. */
export async function untilQuiet(fsd: Fsd, userId: string, quietMs: number, limitMs: number): Promise<boolean> {
  const working = async () => {
    for (const { id } of (await fsd.sessions.list({ userId })) as Array<{ id: string }>) {
      if ((await fsd.sessions.requests(id, { limit: 50 })).some((request) => !SETTLED.has(String(request.status)))) return true;
    }
    return false;
  };
  for (let waited = 0, still = 0; waited < limitMs; waited += 2_000) {
    still = (await working()) ? 0 : still + 2_000;
    if (still >= quietMs) return true;
    await sleep(2_000);
  }
  return false;
}

/** Every item of a session. */
export async function itemsOf(fsd: Fsd, sessionId: string): Promise<Item[]> {
  const items: Item[] = [];
  for (let offset = 0; ; ) {
    const page = (await fsd.sessions.state(sessionId, { includeItems: true, offset, limit: 100 })) as {
      items?: Item[];
      pagination?: { hasMore: boolean; nextOffset: number };
    };
    items.push(...(page.items ?? []));
    if (page.pagination?.hasMore !== true) return items;
    offset = page.pagination.nextOffset;
  }
}
