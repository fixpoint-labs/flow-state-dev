/**
 * The devteam, served for legs b and c: `fsdev serve` over the closure's lab
 * config (`lab/fsdev.config.mts`) in a tree (this checkout, or a
 * `GOAL_COMMIT` checkout), on a scratch SQLite store, driven over its public
 * routes as the Lab's owner, and read back from the store file.
 *
 * A served host, not one `fsdev run` per line: a task's ending that lands
 * after a turn reaches the conversation through the board's notice entry,
 * which runs in the background, and a one-shot `fsdev run` exits before it
 * does. Each line is still one request over the flow's `respond` route.
 */
import { copyFileSync, mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { LAB_USERS } from "../../packages/shift-manager/teams/devteam/host.mts";
import { clientFor } from "../closure-smarter-agents/closure.mts";
import { freePort, intentFreeEnv, sleep, startHost, type Host } from "../lib/index.mts";

/** The EM, by its worker id. */
const EM = "eng.em";
const OWNER = LAB_USERS.owner;
const CONFIG = fileURLToPath(new URL("./lab/fsdev.config.mts", import.meta.url));

/** A task row as the store holds it. */
export type Row = { id: string; status: string; goal?: string; metadata?: Record<string, unknown>; board: string };
/** An error report row as the store holds it. */
export type Report = { key: string; count: number; occurrences: Array<{ taskId?: string; requestId?: string }>; task?: { error?: string } };
/** One stored item of a request. */
export type StoredItem = { type: string; data: Record<string, any> };

export interface ServedDevteam {
  host: Host;
  /** A fresh EM session, as Shift Manager opens one. */
  emSession(): Promise<string>;
  /** Send `line` to the EM's `respond` in `sessionId`; resolves once that request ends. */
  say(sessionId: string, line: string): Promise<{ requestId: string; status: string }>;
  /** Every task row on every session board. */
  rows(): Row[];
  /** Every error report row (the reporter's own bookkeeping rows left out). */
  reports(): Report[];
  /** The items one request stored. */
  items(requestId: string): StoredItem[];
  /** One request's stored request state. */
  requestState(requestId: string): Record<string, any>;
  /** Delete a session, as a person removing a conversation does. */
  deleteSession(sessionId: string): Promise<number>;
}

/**
 * Serve the devteam from the tree at `root` on a store in `scratch`. The lab
 * config is copied into `root` when it is another checkout, so that tree's own
 * packages load it. `env` reaches the server (a control's patch env included).
 */
export async function serveDevteam(options: {
  root: string;
  scratch: string;
  env?: NodeJS.ProcessEnv;
  host: (options: Parameters<typeof startHost>[0]) => Promise<Host>;
}): Promise<ServedDevteam> {
  const { root, scratch } = options;
  mkdirSync(scratch, { recursive: true });
  const config = join(root, "goals", "closure-hooks", "lab", "fsdev.config.mts");
  if (config !== CONFIG) {
    mkdirSync(join(root, "goals", "closure-hooks", "lab"), { recursive: true });
    copyFileSync(CONFIG, config);
  }
  const store = join(scratch, "lab.sqlite");
  const port = await freePort();
  const host = await options.host({
    name: "setup: the devteam",
    command: join(root, "node_modules", ".bin", "tsx"),
    args: [join(root, "packages", "fsdev", "src", "bin.ts"), "serve", "--config", config, "--host", "127.0.0.1", "--port", String(port)],
    cwd: join(root, "packages", "shift-manager", "teams", "devteam"),
    // The EM's model ladder is its WORKER.md's, not the shell's.
    env: intentFreeEnv({ ...process.env, ...(options.env ?? {}) }, { CLOSURE_HOOKS_STORE: store }),
    port,
    ready: "/healthz",
    timeoutMs: 240_000,
  });
  const fsd = clientFor(host.origin, OWNER.userId, OWNER.bearer);
  const db = () => {
    const opened = new DatabaseSync(store, { readOnly: true });
    opened.exec("PRAGMA busy_timeout = 5000");
    return opened;
  };
  const read = <T,>(sql: string, ...args: string[]): T[] => {
    const opened = db();
    try {
      return opened.prepare(sql).all(...args) as T[];
    } finally {
      opened.close();
    }
  };

  return {
    host,
    emSession: async () => (await createWorkforceClient(fsd).startSession(EM)).id,
    say: async (sessionId, line) => {
      const sent = await fsd.flow("em").send("respond", { message: line }, { sessionId });
      const { status } = await sent.wait();
      return { requestId: sent.id, status };
    },
    rows: () =>
      read<{ scope_id: string; state: string }>(
        "SELECT scope_id, state FROM resource_state WHERE scope_type = 'session' AND resource_key LIKE 'tasks/%' AND lifecycle = 'live'",
      ).map((r) => ({ ...(JSON.parse(r.state) as Omit<Row, "board">), board: r.scope_id })),
    reports: () =>
      read<{ resource_key: string; state: string }>(
        "SELECT resource_key, state FROM resource_state WHERE scope_type = 'org' AND resource_key LIKE 'error-reports/%' AND lifecycle = 'live'",
      )
        .map((r) => ({ key: r.resource_key, ...(JSON.parse(r.state) as Omit<Report, "key">) }))
        .filter((r) => Array.isArray(r.occurrences)),
    items: (requestId) =>
      read<{ item_type: string; data: string }>("SELECT item_type, data FROM request_items WHERE request_id = ? ORDER BY sequence", requestId).map((r) => ({
        type: r.item_type,
        data: JSON.parse(r.data) as Record<string, any>,
      })),
    requestState: (requestId) => {
      const [row] = read<{ data: string }>("SELECT data FROM requests WHERE id = ?", requestId);
      return ((row === undefined ? {} : JSON.parse(row.data).state) ?? {}) as Record<string, any>;
    },
    deleteSession: async (sessionId) => {
      const response = await fetch(`${host.origin}/api/flows/sessions/${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${OWNER.bearer}`, "x-user": OWNER.userId },
      });
      void response.body?.cancel().catch(() => undefined);
      return response.status;
    },
  };
}

/**
 * What a line to the EM must say for it to file at all. The board tells a
 * filing turn to read a delegate's `inputSchema` with `listDelegates` first,
 * and the EM's turn has no `listDelegates` (a finding, recorded in goal.md),
 * so the line names the coder's input shape itself.
 */
export const CODER_SHAPE =
  'eng.coder takes input {"mode":"implement","issue":"<slug>","project":{"visibility":"shared","id":"storefront"}} and you have no listDelegates tool, so use exactly that shape.';

/** The most fresh sessions {@link fileFromLine} tries before it gives up, by default. */
export const FILE_TRIES = 5;

/**
 * Send `line` to a fresh EM session until a turn files a row there, at most
 * {@link FILE_TRIES} sessions. The retry is for the EM declining to file
 * (the `listDelegates` finding), never for the claim a leg grades: each try
 * is a new session, so nothing one try did reaches the next.
 */
export async function fileFromLine(
  lab: ServedDevteam,
  line: string,
  budget: number = FILE_TRIES,
): Promise<{ session: string; requestId: string; status: string; row: Row; tries: number } | { tries: number; declined: string }> {
  for (let tries = 1; tries <= budget; tries++) {
    const session = await lab.emSession();
    const said = await lab.say(session, line);
    const row = lab.rows().find((r) => r.board === session);
    if (row !== undefined) return { session, ...said, row, tries };
  }
  return { tries: budget, declined: `the EM filed nothing in ${budget} fresh sessions` };
}

/** The occurrences every report holds for `taskId`: one per time the task's failure was reported. */
export function occurrencesOf(reports: readonly Report[], taskId: string): number {
  return reports.flatMap((r) => r.occurrences).filter((o) => o.taskId === taskId).length;
}

/** Poll `probe` every second until it returns a value or `ms` runs out. */
export async function waitFor<T>(probe: () => T | undefined, ms: number): Promise<T | undefined> {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(1_000)) {
    const value = probe();
    if (value !== undefined) return value;
  }
  return probe();
}
