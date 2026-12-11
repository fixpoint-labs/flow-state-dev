/**
 * What the Teammates lab's goal checks share: Teammates served from a scratch
 * git repository as its folder (the `.flow-state/` layout, trusted with
 * `teammates init --trust`), with a home of the run's own, and a session's
 * items read through the public client.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import type { PrincipalResolutionContext } from "@flow-state-dev/core/types";
import { intentFreeEnv, refuseIfAnswering, repoPath, sleep, stopProcessGroup } from "../lib/index.mts";

/** The package whose `teammates` command, config and pages the lab serves. */
export const TEAMMATES_PACKAGE = repoPath("packages", "teammates");
/** The `teammates` command, as an install runs it. */
export const TEAMMATES_BIN = join(TEAMMATES_PACKAGE, "bin", "teammates.mjs");
const FSDEV = repoPath("packages", "fsdev", "bin", "fsdev.ts");
const TSX = repoPath("node_modules", ".bin", "tsx");
export { sleep };
export type Fsd = ReturnType<typeof createClient>;
export type Item = { type: string; role?: string; requestId?: string; blockName?: string; content?: { text?: string }[] };

/** The store `teammates start` keeps for the folder `workdir`. */
export const teammatesStore = (workdir: string) => join(workdir, ".flow-state", "data", "teammates", "teammates.sqlite");

/**
 * Make `workdir` a Teammates folder: a git repository (made empty when there is none), trusted
 * with `teammates init --trust` under `home`. Returns the environment a process serving it runs
 * with: `home` as HOME, and `env` (its `TEAMMATES_*` pin settings, as a launch environment does).
 */
export function teammatesFolder(workdir: string, home: string, env: Record<string, string> = {}): Record<string, string> {
  if (!existsSync(workdir)) {
    mkdirSync(workdir, { recursive: true });
    execFileSync("git", ["init", "-q", workdir]);
  }
  mkdirSync(home, { recursive: true });
  const served = intentFreeEnv(process.env, { GOAL_CONTROL: "", NO_COLOR: "1", ...env, HOME: home });
  const init = spawnSync(process.execPath, [TEAMMATES_BIN, "init", workdir, "--trust"], { env: served, encoding: "utf8", timeout: 120_000 });
  if (init.status !== 0) throw new Error(`setup: teammates init ${workdir} --trust exited ${init.status}: ${`${init.stdout}${init.stderr}`.slice(-1000)}`);
  return served;
}

/**
 * Serve the folder `workdir` on `port` and wait until it answers: `teammates start`, or, when
 * `pages` names a built pages folder of the goal's own (a patched copy), `fsdev dev` over
 * Teammates' own config in the folder, which opens it the same way (`openAppFolder`).
 */
export async function serveTeammatesFolder(o: { workdir: string; env: Record<string, string>; port: number; pages?: string; log: string }): Promise<{ child: ChildProcess; origin: string; log: () => string }> {
  const origin = `http://127.0.0.1:${o.port}`;
  await refuseIfAnswering(origin);
  const [command, args, cwd] =
    o.pages === undefined
      ? [process.execPath, [TEAMMATES_BIN, "start", o.workdir, "--port", String(o.port), "--no-open"], o.workdir]
      : [TSX, [FSDEV, "dev", "--app", o.pages, "--config", join(TEAMMATES_PACKAGE, "fsdev.config.mts"), "--port", String(o.port), "--no-open"], o.workdir];
  let log = "";
  const child = spawn(command, args, { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"], env: o.env });
  const keep = (chunk: Buffer) => {
    log += chunk.toString();
    writeFileSync(o.log, log);
  };
  child.stdout!.on("data", keep);
  child.stderr!.on("data", keep);
  for (const until = Date.now() + 120_000; Date.now() < until; await sleep(500)) {
    if (child.exitCode !== null) throw new Error(`setup: Teammates exited (${child.exitCode}); log tail:\n${log.slice(-2000)}`);
    if (await fetch(`${origin}/api/flows`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false)) return { child, origin, log: () => log };
  }
  stopProcessGroup(child);
  throw new Error(`setup: Teammates did not answer on ${origin} within 120s; log tail:\n${log.slice(-2000)}`);
}

/**
 * Teammates for `user` over the folder `workdir` (an empty git repository is made there when none
 * exists), its home under `dir`, so a fresh `dir` is a fresh store and trust. `env`'s `TEAMMATES_*`
 * pin settings as the launch environment does. `pages` is a built pages folder to serve in place
 * of the package's own; `port` the port (default: a random one; pass the last one to serve again
 * where an open page still looks).
 */
export async function startTeammates(
  dir: string,
  user: string,
  env: Record<string, string>,
  workdir = join(dir, "workdir"),
  pages?: string,
  port = 46_000 + randomInt(0, 9_000),
  config?: string,
): Promise<{ child: ChildProcess; origin: string }> {
  if (config !== undefined) return startGoalHost(dir, user, env, workdir, port, config);
  const served = teammatesFolder(workdir, join(dir, "home"), { TEAMMATES_USER: user, ...env });
  const { child, origin } = await serveTeammatesFolder({ workdir, env: served, port, ...(pages === undefined ? {} : { pages }), log: join(dir, "server.log") });
  return { child, origin };
}

/**
 * A goal's own host config (`config`) over `openTeammates`, with test doubles the `teammates`
 * command takes no seam for (a signed-in user per request, a scripted planner, a workers tree).
 * Its env is the config's own contract, not Teammates' settings. Pending a decision on whether the
 * start hook grows those seams; until then these goals keep their own host.
 */
async function startGoalHost(dir: string, user: string, env: Record<string, string>, workdir: string, port: number, config: string): Promise<{ child: ChildProcess; origin: string }> {
  if (!existsSync(workdir)) {
    mkdirSync(workdir, { recursive: true });
    execFileSync("git", ["init", "-q", workdir]);
  }
  const origin = `http://127.0.0.1:${port}`;
  await refuseIfAnswering(origin);
  let log = "";
  const child = spawn(TSX, [FSDEV, "dev", "--app", "@flow-state-dev/teammates/app", "--config", config, "--port", String(port), "--no-open"], {
    cwd: TEAMMATES_PACKAGE,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: intentFreeEnv(process.env, { GOAL_CONTROL: "", TEAMMATES_STORE: join(dir, "teammates.sqlite"), TEAMMATES_USER: user, TEAMMATES_WORKDIR: workdir, ...env }),
  });
  const keep = (chunk: Buffer) => {
    log += chunk.toString();
    writeFileSync(join(dir, "server.log"), log);
  };
  child.stdout!.on("data", keep);
  child.stderr!.on("data", keep);
  for (const until = Date.now() + 120_000; Date.now() < until; await sleep(500)) {
    if (child.exitCode !== null) throw new Error(`setup: the goal's host exited (${child.exitCode}); log tail:\n${log.slice(-2000)}`);
    if (await fetch(origin, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false)) return { child, origin };
  }
  stopProcessGroup(child);
  throw new Error(`setup: the goal's host did not answer on ${origin} within 120s; log tail:\n${log.slice(-2000)}`);
}

/**
 * Two signed-in users on one lab: the lab takes every request as its own user,
 * so a goal with a second one serves a host whose `user` option is
 * {@link signedInUser}, and calls it through {@link signedInClient}, which says
 * who is calling the way a session cookie would.
 */
const SIGNED_IN = "x-user";
/** The caller a request names in {@link SIGNED_IN}, for `openTeammates`'s `user`; `undefined` without one. */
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
