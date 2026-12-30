/**
 * A Lab served by `fsdev dev` over its own config, for the goals that work it
 * over HTTP. No app's pages are served, so a goal needs no build of one.
 *
 * Kept out of `index.mts`: only the Lab goals need it.
 *
 *   import { labRoutes, serveLab } from "../../lib/lab-server.mts";
 *
 * - {@link serveLab}: `fsdev dev` over a Lab's `fsdev` config, from a scratch
 *   working directory. It serves another checkout when given `root`, `tsx` and
 *   `timeoutMs`. It spawns the command `detached` and stops the whole group,
 *   so `crashAndRestart` (`server.mts`) can crash it.
 * - {@link labApi}: the Lab's HTTP routes, read with the goal's own requests,
 *   so a goal's oracle is the store, and {@link labRoutes}, the same read as
 *   one verified user.
 * - {@link pendingSeatAsks}: the person's pending asks on the seats' sessions,
 *   and {@link workerOf}, the worker a listed session names.
 * - {@link devteamDir}: the DevTeam sample install (`goals/lib/devteam`), and
 *   {@link devteamShiftCoordinatorModel}, the model its Shift Coordinator
 *   names, which a goal that drives it on a real model gates its keys on.
 */
import { onClosed, stopProcessGroup } from "./server.mts";
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { WORKER_ID_STATE_KEY } from "@flow-state-dev/workforce/browser";
import { intentFreeEnv } from "./env.mts";
import { REPO_ROOT, repoPath } from "./paths.mts";
import { sleep } from "./time.mts";

/**
 * The DevTeam sample install in the checkout at `root` (this one by default).
 * A goal run against an older commit finds it where that commit kept it, in
 * the package that owned it then.
 */
export function devteamDir(root: string = REPO_ROOT): string {
  const dir = join(root, "goals", "lib", "devteam");
  return existsSync(dir) ? dir : join(root, "packages", "shift-manager", "teams", "devteam");
}

/**
 * The model DevTeam's Shift Coordinator names on its `WORKER.md`'s `model:` line,
 * in the tree at `root` (this checkout by default). Read from the file, so a
 * goal's key gate follows the model the Shift Coordinator runs on.
 */
export function devteamShiftCoordinatorModel(root: string = REPO_ROOT): string {
  const file = join(devteamDir(root), "workforce", "org", "workers", "shift-coordinator", "WORKER.md");
  const model = /^model:\s*(\S+)\s*$/m.exec(readFileSync(file, "utf8"))?.[1];
  if (model === undefined) throw new Error(`setup: ${file} names no model`);
  return model;
}

/** The pages' origin a running `fsdev dev` printed, on `127.0.0.1` where it listens. `undefined` until its banner's last line prints. */
function servedOrigin(log: string): string | undefined {
  const at = /running at\s+(http:\/\/\S+)/.exec(log);
  if (at === null || !/Data:/.test(log.slice(at.index))) return undefined;
  return new URL(at[1]!.replace("//localhost:", "//127.0.0.1:")).origin;
}

const TSX = repoPath("node_modules", ".bin", "tsx");

/** An `fsdev dev` serving a Lab. */
export type ServedLab = { origin: string; workDir: string; child: ChildProcess; log: () => string; exited: Promise<void>; stop: () => Promise<void> };

/**
 * `fsdev dev` over the Lab at `config`, from a fresh working directory under
 * `<scratch>/labs`. `env` is added to the child's environment; `GOAL_CONTROL`
 * is always cleared, since a Lab's config may read it too, and the intent
 * ladder is stripped. Under a control's patches the control's patch env wins:
 * its patches reach the server beside any `env` names (`inheritedPatches`).
 */
export async function serveLab(options: {
  scratch: string;
  label: string;
  config: string;
  env?: Record<string, string>;
  /** The repository checkout whose `fsdev` serves. Default: this one. */
  root?: string;
  /** `tsx` that runs the start command. Default: this workspace's. */
  tsx?: string;
  /** How long the start may take before it is refused. Default: 90s. */
  timeoutMs?: number;
  /** The working directory to serve from: an earlier start's `workDir`, to restart on the files it keeps there (the default local blob folder). Default: a fresh one. */
  workDir?: string;
}): Promise<ServedLab> {
  const root = options.root ?? REPO_ROOT;
  const tsx = options.tsx ?? TSX;
  mkdirSync(join(options.scratch, "labs"), { recursive: true });
  const workDir = options.workDir ?? mkdtempSync(join(options.scratch, "labs", `${options.label}-`));
  const env = intentFreeEnv(process.env, { INIT_CWD: workDir, GOAL_CONTROL: "", ...options.env, ...inheritedPatches(options.env) });
  const marks = patchMarks(options.env);
  let log = "";
  const child = spawn(tsx, [join(root, "packages", "fsdev", "bin", "fsdev.ts"), "dev", "--config", options.config, "--port", "0", "--no-open"], {
    cwd: workDir,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    // Its own process group, so a stop or a crash reaches the server under the `tsx` wrapper.
    detached: true,
  });
  child.stdout!.on("data", (d) => (log += String(d)));
  child.stderr!.on("data", (d) => (log += String(d)));
  let spawnError: Error | undefined;
  child.once("error", (error) => { spawnError = error; });
  let gone = false;
  const exited = new Promise<void>((resolve) =>
    onClosed(child, () => {
      gone = true;
      if (marks !== undefined && existsSync(marks.own)) appendFileSync(marks.control, readFileSync(marks.own, "utf8"));
      resolve();
    }),
  );
  const stop = async () => {
    stopProcessGroup(child);
    await exited;
  };
  for (let waited = 0; waited < (options.timeoutMs ?? 90_000); waited += 250) {
    if (spawnError !== undefined) throw spawnError;
    if (gone) break;
    const origin = servedOrigin(log);
    if (origin !== undefined) return { origin, workDir, child, log: () => log, exited, stop };
    await sleep(250);
  }
  stopProcessGroup(child);
  throw new Error(`fsdev dev never served ${options.label}. Log tail:\n${log.slice(-2000)}`);
}

/** A `GOAL_MODULE_PATCH` value: the patches the load hook applies, and the file it marks each patched module in. */
type PatchSpec = { patches: unknown[]; mark?: string };

function patchSpec(raw: string | undefined): PatchSpec | undefined {
  if (raw === undefined || raw === "") return undefined;
  try {
    return JSON.parse(raw) as PatchSpec;
  } catch (error) {
    throw new Error(`malformed GOAL_MODULE_PATCH: ${(error as Error).message}`);
  }
}

/**
 * The patch env for the served command when this process runs under a
 * control's patches (the goal DSL re-runs a goal with `GOAL_MODULE_PATCH` and
 * the hook on `NODE_OPTIONS`): the control's patches always reach the server,
 * ahead of any the goal's own `env` names, and its `NODE_OPTIONS` keep the
 * hook. `{}` when no control patched this process.
 */
function inheritedPatches(own: Record<string, string> | undefined): Record<string, string> {
  const inherited = patchSpec(process.env.GOAL_MODULE_PATCH);
  if (inherited === undefined) return {};
  const mine = patchSpec(own?.GOAL_MODULE_PATCH);
  const inheritedOptions = process.env.NODE_OPTIONS ?? "";
  const ownOptions = own?.NODE_OPTIONS;
  return {
    NODE_OPTIONS: ownOptions === undefined || ownOptions.includes(inheritedOptions) ? (ownOptions ?? inheritedOptions) : `${inheritedOptions} ${ownOptions}`,
    GOAL_MODULE_PATCH: JSON.stringify({ patches: [...inherited.patches, ...(mine?.patches ?? [])], mark: mine?.mark ?? inherited.mark }),
  };
}

/**
 * When the control's and the goal's patches both reach the server, the hook
 * marks one file, the goal's, which the goal may check while the server runs.
 * The control's mark gets a copy once the server exits, before the run that
 * checks it ends.
 */
function patchMarks(own: Record<string, string> | undefined): { control: string; own: string } | undefined {
  const control = patchSpec(process.env.GOAL_MODULE_PATCH)?.mark;
  const mine = patchSpec(own?.GOAL_MODULE_PATCH)?.mark;
  return control === undefined || mine === undefined || control === mine ? undefined : { control, own: mine };
}

/** GET/POST against a Lab's routes, with the user's bearer when the Lab has one. */
export function labApi(origin: string, bearer: string | undefined) {
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => {
    const response = await fetch(`${origin}/api/flows${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(bearer === undefined ? {} : { authorization: `Bearer ${bearer}` }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (text.length === 0) return { status: response.status, body: null };
    try {
      return { status: response.status, body: JSON.parse(text) };
    } catch {
      throw new Error(`${method} ${path}: ${response.status}, and the body is not JSON: ${text.slice(0, 200)}`);
    }
  };
  const get = async (path: string): Promise<any> => {
    const { status, body } = await call("GET", path);
    if (status !== 200) throw new Error(`GET ${path}: ${status} ${JSON.stringify(body)}`);
    return body;
  };
  /** Every row of a collection, through one session, page by page. */
  const collection = async (sessionId: string, ref: string): Promise<Array<Record<string, any>>> => {
    const rows: Array<Record<string, any>> = [];
    let cursor: string | undefined;
    for (let page = 0; page < 100; page += 1) {
      const body = await get(
        `/sessions/${encodeURIComponent(sessionId)}/resources/${encodeURIComponent(ref)}?limit=200${cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`}`,
      );
      rows.push(...((body.items ?? []) as Array<{ clientData?: Record<string, any> }>).map((i) => i.clientData ?? {}));
      if (body.nextCursor === undefined || body.nextCursor === null || body.nextCursor === cursor) break;
      cursor = body.nextCursor;
    }
    return rows;
  };
  /** Every item in one session, oldest first. `types` limits the query to those item types; omit it for every type. */
  const items = async (sessionId: string, types: string[] = []): Promise<Array<Record<string, any>>> => {
    const out: Array<Record<string, any>> = [];
    const typeQuery = types.length === 0 ? "" : `&item_types=${types.join(",")}`;
    for (let offset = 0, page = 0; page < 100; page += 1) {
      const body = await get(
        `/sessions/${encodeURIComponent(sessionId)}/state?include_items=true${typeQuery}&offset=${offset}&limit=200`,
      );
      out.push(...(body.items ?? []));
      if (body.pagination?.hasMore !== true) break;
      offset = body.pagination.nextOffset ?? offset + 200;
    }
    return out;
  };
  return { call, get, collection, items };
}

/** A Lab's routes, as {@link labApi} reads them. */
export type LabApi = ReturnType<typeof labApi>;

/** Suspension reasons that are a person being asked something. */
const PERSON_REASONS = new Set(["user_approval", "user_input"]);

/** The worker a listed session runs, as its state names it (`workerId`), or `null` when it names none. */
export function workerOf(session: Readonly<Record<string, any>>): string | null {
  const worker = session.state?.[WORKER_ID_STATE_KEY];
  return typeof worker === "string" ? worker : null;
}

/** A person-ask still pending in a seat's session. */
export type PendingAsk = {
  suspensionId: string;
  /** The session it waits in. */
  sessionId: string;
  /** The seat that session names as its worker, or `null` when it names none. */
  seatId: string | null;
};

/**
 * The person's pending asks, read from the seats' sessions: a session on a
 * seat's kind that names that seat as its worker, or names no worker at all,
 * whose asks are then the seat-less ones. An ask is a suspension asking a
 * person that holds no resume.
 *
 * @param api Reads one session's items by type: {@link LabApi}'s `items`, or a goal's own.
 * @param sessions The person's session listing, dispatch runs included: a seat
 *   a mailbox post woke asks from one.
 * @param seats The inventory's seats, each with the kind it runs on.
 */
export async function pendingSeatAsks(
  api: { items(sessionId: string, types: string[]): Promise<Array<Record<string, any>>> },
  sessions: ReadonlyArray<Readonly<Record<string, any>>>,
  seats: ReadonlyArray<{ id: string; kind: string | null }>,
): Promise<PendingAsk[]> {
  const ids = new Set(seats.map((s) => s.id));
  const kinds = new Set(seats.flatMap((s) => (s.kind === null ? [] : [s.kind])));
  const asks: PendingAsk[] = [];
  for (const session of sessions) {
    const seatId = workerOf(session);
    if (!kinds.has(String(session.flowKind)) || (seatId !== null && !ids.has(seatId))) continue;
    const found = await api.items(String(session.id), ["suspension", "suspension_resume"]);
    const resumed = new Set(found.filter((i) => i.type === "suspension_resume").map((i) => String(i.suspensionId)));
    for (const item of found) {
      if (item.type === "suspension" && PERSON_REASONS.has(String(item.reason)) && !resumed.has(String(item.suspensionId))) {
        asks.push({ suspensionId: String(item.suspensionId), sessionId: String(session.id), seatId });
      }
    }
  }
  return asks;
}

/** One verified person, as the Lab's door knows them. */
export interface LabUser {
  userId: string;
  bearer: string;
}

/** A stored item, as the session state route hands it back. */
export type StoredItem = {
  id: string;
  type: string;
  role?: string;
  requestId?: string;
  suspensionId?: string;
  reason?: string;
  message?: string;
  status?: string;
  data?: unknown;
  dataType?: string;
  value?: unknown;
  content?: unknown;
  output?: unknown;
  error?: { message?: string };
  toolCall?: { callId?: string; name?: string; arguments?: string };
  createdAt?: number;
};

/** The request states a turn is still running in. */
const RUNNING = ["pending", "queued", "in_progress", "running"];

/**
 * {@link labApi} read as `user`. Collections are addressed by the key pattern
 * the session's manifest publishes. The fetch and the row paging are `labApi`'s.
 */
export function labRoutes(origin: string, user: LabUser) {
  const api = labApi(origin, user.bearer === "" ? undefined : user.bearer);
  const enc = encodeURIComponent;
  /** The collection ref a session's manifest publishes for a key pattern, or `undefined`. */
  const refOf = async (sessionId: string, pattern: string): Promise<string | undefined> => {
    const manifest = await api.get(`/sessions/${enc(sessionId)}/manifest`);
    return (manifest.resources as Array<{ kind: string; pattern?: string; ref: string }>).find((r) => r.kind === "collection" && r.pattern === pattern)?.ref;
  };
  /** Every row of the collection at `pattern`, read through `sessionId`. Throws when the session declares none. */
  const collection = async (sessionId: string, pattern: string): Promise<Array<Record<string, any>>> => {
    const ref = await refOf(sessionId, pattern);
    if (ref === undefined) throw new Error(`session ${sessionId} declares no collection ${pattern}`);
    return api.collection(sessionId, ref);
  };
  /** Every item of `types` (comma-separated) in one session, in stored order. */
  const items = (sessionId: string, types: string): Promise<StoredItem[]> =>
    api.items(sessionId, types === "" ? [] : types.split(",")) as Promise<StoredItem[]>;
  /** The user's sessions, dispatch runs included. */
  const sessions = async (): Promise<Array<{ id: string; flowId?: string; flowKind?: string; parentSessionId?: string | null; createdAt: number }>> =>
    (await api.get(`/sessions?userId=${enc(user.userId)}&include=dispatch-runs`)).sessions ?? [];
  /** The requests one session holds, newest last as the route lists them. */
  const requests = async (sessionId: string): Promise<Array<Record<string, any>>> => {
    const out: Array<Record<string, any>> = [];
    for (let offset = 0; offset < 5000; offset += 200) {
      const listed = await api.get(`/sessions/${enc(sessionId)}/requests?include_result_output=true&limit=200&offset=${offset}`);
      const page = (listed.requests ?? []) as Array<Record<string, any>>;
      out.push(...page);
      if (page.length < 200) break;
    }
    return out;
  };
  /** A request's status. */
  const status = async (flowId: string, requestId: string): Promise<string | undefined> =>
    (await api.call("GET", `/${enc(flowId)}/requests/${enc(requestId)}/status`)).body?.status as string | undefined;
  /** Wait for a request to leave the running states (and `suspended`, when `pastSuspended`). */
  const settle = async (flowId: string, requestId: string, timeoutMs: number, pastSuspended = false): Promise<string> => {
    const running = [...RUNNING, ...(pastSuspended ? ["suspended"] : [])];
    for (const until = Date.now() + timeoutMs; Date.now() < until; await sleep(500)) {
      const now = await status(flowId, requestId);
      if (now !== undefined && !running.includes(now)) return now;
    }
    return "timed-out";
  };
  /** Run one action and wait for it to end: its status, and its output or error. */
  const act = async (kind: string, sessionId: string, action: string, input: unknown): Promise<{ status: string; output: any; error: string | undefined }> => {
    const posted = await api.call("POST", `/${enc(kind)}/${enc(sessionId)}/actions/${enc(action)}`, { userId: user.userId, input });
    if (posted.status !== 202) return { status: `http ${posted.status}`, output: undefined, error: JSON.stringify(posted.body) };
    const requestId = String(posted.body?.request?.id);
    const settled = await settle(kind, requestId, 60_000);
    const found = (await requests(sessionId)).find((r) => r.id === requestId);
    return { status: settled, output: found?.result?.output, error: found?.result?.error?.message };
  };
  return { user, call: api.call, get: api.get, refOf, collection, items, sessions, requests, status, settle, act };
}

/** What {@link labRoutes} returns. */
export type LabRoutes = ReturnType<typeof labRoutes>;
