/**
 * What the Teammates lab's goal checks share: the lab served on a fresh store
 * over a scratch git checkout as its working folder, and a session's items
 * read through the public client.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import type { Page } from "playwright";
import type { PrincipalResolutionContext } from "@flow-state-dev/core/types";
import { intentFreeEnv, refuseIfAnswering, repoPath, sleep, stopProcessGroup } from "../lib/index.mts";

const LAB = repoPath("labs", "teammates");
export { sleep };
export type Fsd = ReturnType<typeof createClient>;
export type Item = { type: string; role?: string; requestId?: string; blockName?: string; content?: { text?: string }[] };

/**
 * The Teammates lab for `user` on a fresh store under `dir`, its working
 * folder `workdir` (an empty git checkout is made there when none exists).
 * `app` is what `--app` serves (default: the package's built pages), and
 * `port` the port to serve on (default: a random one; pass the last one to
 * serve again where an open page still looks).
 *
 * The lab takes a call only with the operator credential its start printed:
 * `link` is the address that hands it to a page (open it first in a tab),
 * and `fetcher` sends it on every call, for a client's `fetcher`.
 */
export async function startTeammates(
  dir: string,
  user: string,
  env: Record<string, string>,
  workdir = join(dir, "workdir"),
  app = "@flow-state-dev/teammates",
  port = 46_000 + randomInt(0, 9_000)
): Promise<Lab> {
  if (!existsSync(workdir)) {
    mkdirSync(workdir, { recursive: true });
    execFileSync("git", ["init", "-q", workdir]);
  }
  const origin = `http://127.0.0.1:${port}`;
  await refuseIfAnswering(origin);
  let log = "";
  const child = spawn("npx", ["tsx", "../../packages/fsdev/bin/fsdev.ts", "dev", "--app", app, "--port", String(port), "--no-open"], {
    cwd: LAB,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: intentFreeEnv(process.env, {
      GOAL_CONTROL: "",
      TEAMMATES_STORE: join(dir, "teammates.sqlite"),
      TEAMMATES_USER: user,
      TEAMMATES_WORKDIR: workdir,
      ...env,
    }),
  });
  const keep = (chunk: Buffer) => {
    log += chunk.toString();
    writeFileSync(join(dir, "server.log"), log);
  };
  child.stdout!.on("data", keep);
  child.stderr!.on("data", keep);
  for (const until = Date.now() + 120_000; Date.now() < until; ) {
    if (child.exitCode !== null) throw new Error(`setup: the lab exited (${child.exitCode}); log tail:\n${log.slice(-2000)}`);
    // The banner's link carries the credential; a host that declares none (a goal's control) prints its flows and no link.
    const credential = credentialIn(log) ?? (/ Flows: /.test(log) ? "" : undefined);
    if (credential !== undefined && (await fetch(origin, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false))) return lab(child, origin, credential);
    await sleep(500);
  }
  stopProcessGroup(child);
  throw new Error(`setup: the lab did not answer on ${origin} within 120s; log tail:\n${log.slice(-2000)}`);
}

/** A started lab: its process, its address, and the operator credential its start printed. */
export interface Lab {
  child: ChildProcess;
  origin: string;
  /** The operator credential, as the banner's link carries it after the `#`; `""` when the host declares none. */
  credential: string;
  /** `origin` with the credential after the `#`: open it first, and the tab keeps it. */
  link: string;
  /** A fetch that sends the credential on every call. */
  fetcher: typeof fetch;
}

/** The operator credential a start's banner prints after `#fsd-token=`, the last one when the log holds several. */
export const credentialIn = (log: string): string | undefined => [...log.matchAll(/#fsd-token=([A-Za-z0-9_-]+)/g)].at(-1)?.[1];

/**
 * Send `credential()` on every API call `page` makes, read at each call: a page left open across a restart
 * keeps working, as it would once the person opened the restarted server's link.
 */
export async function sendCredential(page: Page, credential: () => string): Promise<void> {
  await page.route(/\/api\/flows\//, (route) => route.continue({ headers: { ...route.request().headers(), authorization: `Bearer ${credential()}` } }));
}

/** {@link Lab} for a started server. */
export function lab(child: ChildProcess, origin: string, credential: string): Lab {
  const fetcher = ((input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (!headers.has("authorization") && credential !== "") headers.set("authorization", `Bearer ${credential}`);
    return fetch(input, { ...init, headers });
  }) as typeof fetch;
  return { child, origin, credential, link: `${origin}/#fsd-token=${credential}`, fetcher };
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
