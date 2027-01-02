/**
 * The session's pull-request record: one row per pull request the session
 * opened, whichever harness or generator opened it.
 *
 * A coding run can open several pull requests, and the links are already in
 * the stream: every harness and the generator emit each tool call as a
 * `tool_output` item with its arguments and output. This file reads them out
 * and keeps them. It is a record of what the session opened, never a work
 * queue: nothing in it starts work, and nothing a client sends writes to it.
 *
 * This file owns:
 *
 * - {@link OBSERVED_PULL_REQUESTS} / {@link observedPullRequestsCollection} /
 *   {@link observedPullRequestStateSchema} — the rows. Neutral: host,
 *   repository, number and link. A row's key is
 *   {@link pullRequestKey}, never the link string, which varies.
 * - {@link PullRequestRule} / {@link githubPullRequestRule} /
 *   {@link findOpenedPullRequests} — what counts as "opened": a create call
 *   whose result names the pull request. GitHub is the one rule set shipped;
 *   another forge is another rule, not another record. The rules read text the
 *   tool calls already returned. Core holds no forge client.
 * - {@link writePullRequests} — the one write path. Every writer goes through
 *   it: the recorder (`../helpers/pull-request-recorder`), a host's turn-end
 *   branch check, and a harness handle that names a pull request. Its
 *   `onRecorded` callback fires once per newly recorded pull request, which is how a session
 *   follows a pull request from the moment it is recorded.
 *
 * It sits beside `./harness-plan` (what a run planned) and copies its shape: a
 * session-scoped, live, lazy collection a block declares and a page reads.
 */
import { z } from "zod";
import type { RuntimeItem } from "../items/internal";
import type { BlockContext, DeclaredResourceEntry } from "./block";
import { defineResourceCollection } from "./resource-collection";
import { planKeySegment } from "./harness-plan";

/** Accessor key AND storage prefix for the pull-request rows. */
export const OBSERVED_PULL_REQUESTS = "observed-pull-requests" as const;

// FIX-3008.
/**
 * The event a pull request's merge or close is named by, keyed by its
 * {@link pullRequestKey}: what a task's wait on its pull request and a review
 * of work on one are ended by, and what a followed pull request's close says
 * it is.
 */
export const PULL_REQUEST_EVENT = "pull-request" as const;

/**
 * How a row was found.
 *
 * - `tool` — a create call in the session's tool calls named it.
 * - `branch` — a host's turn-end check found it on the session's branch.
 *
 * A `tool` sighting upgrades a `branch` row, so a branch check that wins the
 * race does not hide the turn that opened it.
 */
export type PullRequestSource = z.infer<typeof pullRequestSourceSchema>;
/** Runtime validator for {@link PullRequestSource}. */
const pullRequestSourceSchema = z.enum(["tool", "branch"]);

// BP-023.
/**
 * One pull request, keyed by {@link pullRequestKey}.
 *
 * `requestId` is a read key: a reader narrows a shared session's rows to the
 * request that opened them by it (a task's run, a turn). It is set once and
 * never moved. `state` is the last state a writer saw (at opening, at the
 * branch check, or at a read of the pull request): each sighting that names
 * one replaces it, so a row reads `merged` once a read saw the merge. Every field is
 * nullable with a null default, so a row written by an older or newer
 * shape still parses.
 */
export const observedPullRequestStateSchema = z.object({
  /** The forge's host, lower-cased (`github.com`). */
  host: z.string().nullable().default(null),
  /** `owner/name`, as the link spelled it. */
  repository: z.string().nullable().default(null),
  /** The pull request's number. */
  number: z.number().int().nullable().default(null),
  /** The pull request's web link. */
  url: z.string().nullable().default(null),
  /** Its title, when the create call or the check said. */
  title: z.string().nullable().default(null),
  /** `open`, `closed`, `merged` or `draft`, as last seen. */
  state: z.string().nullable().default(null),
  /** The branch it merges from, when known. */
  branch: z.string().nullable().default(null),
  /** The request that opened it. A read key. */
  requestId: z.string().nullable().default(null),
  /** How it was found. See {@link PullRequestSource}. */
  source: pullRequestSourceSchema.nullable().default(null),
  /** Epoch millis it was first recorded. */
  firstSeenAt: z.number().nullable().default(null),
});

/** One row of {@link observedPullRequestsCollection}. */
export type ObservedPullRequestState = z.infer<typeof observedPullRequestStateSchema>;

/**
 * The session's pull-request rows.
 *
 * Lazy for the reason the plan record is: a session is reused across runs, and
 * an eager collection loads every row before a writer touches one key. A
 * writer reads and upserts by exact key and never lists. `live` streams each
 * row to an open page as it is written, mid-turn. The client reads; nothing
 * the client sends writes.
 */
export const observedPullRequestsCollection = defineResourceCollection({
  pattern: `${OBSERVED_PULL_REQUESTS}/**`,
  scope: "session",
  prefetchMode: "lazy",
  stateSchema: observedPullRequestStateSchema,
  // FIX-2725: a run's pull requests, found by the run that opened them. Rows key
  // by pull request, so no prefix selects one run; a new index builds from the
  // existing rows at its first lookup.
  indexes: { requestId: (_key: string, state: { requestId?: unknown }) => (typeof state.requestId === "string" ? state.requestId : undefined) },
  client: {
    state: { read: true },
    expose: ["host", "repository", "number", "url", "title", "state", "branch", "requestId", "source", "firstSeenAt"],
    live: true,
  },
});

/** A pull request a rule or a check found. */
export interface PullRequestRef {
  /** The forge's host (`github.com`). */
  readonly host: string;
  /** The repository's owner. */
  readonly owner: string;
  /** The repository's name. */
  readonly name: string;
  readonly number: number;
  /** The pull request's web link. */
  readonly url: string;
  readonly title?: string | null;
  readonly state?: string | null;
  readonly branch?: string | null;
}

/**
 * The parts of a tool call a rule reads: the tool's name, its arguments (a
 * JSON string or a value), and its output (any shape).
 */
export interface PullRequestToolCall {
  readonly name: string;
  readonly arguments: unknown;
  readonly output: unknown;
}

/** A forge's rule: the pull requests one settled tool call opened, or `[]`. */
export interface PullRequestRule {
  /** For status notes. */
  readonly name: string;
  match(call: PullRequestToolCall): PullRequestRef[];
}

/**
 * A row's key: host, owner, repository and number, one segment each, escaped
 * with {@link planKeySegment}. Host, owner and repository are lower-cased,
 * because GitHub reads them case-insensitively, so two spellings of one link
 * land on one row.
 */
export function pullRequestKey(ref: Pick<PullRequestRef, "host" | "owner" | "name" | "number">): string {
  return [ref.host, ref.owner, ref.name]
    .map((part) => planKeySegment(part.toLowerCase()))
    .concat(String(ref.number))
    .join("/");
}

/** The number a {@link pullRequestKey} ends with; `null` when it ends in no positive whole number. */
export function pullRequestNumberOfKey(key: string): number | null {
  const number = Number(key.slice(key.lastIndexOf("/") + 1));
  return Number.isInteger(number) && number > 0 ? number : null;
}

/**
 * Every value inside `value`, outermost first (breadth-first, at most 8 levels
 * deep). A string that holds a JSON object or array is parsed, at any level,
 * so a result wrapped in a text block reads like the result itself; the string
 * is visited too.
 */
function* valuesIn(value: unknown): Generator<unknown> {
  let level: unknown[] = [value];
  for (let depth = 0; depth <= 8 && level.length > 0; depth++) {
    const next: unknown[] = [];
    for (const entry of level) {
      yield entry;
      if (typeof entry === "string") {
        const trimmed = entry.trim();
        if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) continue;
        try {
          next.push(JSON.parse(trimmed));
        } catch {
          // Not JSON: the string itself is already visited.
        }
      } else if (Array.isArray(entry)) {
        next.push(...entry);
      } else if (entry !== null && typeof entry === "object") {
        next.push(...Object.values(entry));
      }
    }
    level = next;
  }
}

/** Every string inside `value`, outermost first. */
function stringsIn(value: unknown): string[] {
  return [...valuesIn(value)].filter((entry): entry is string => typeof entry === "string");
}

/** The arguments as an object, when they are one or a JSON string of one. */
function argumentsObject(args: unknown): Record<string, unknown> {
  if (typeof args === "string") {
    try {
      const parsed: unknown = JSON.parse(args);
      return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return args !== null && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}

/**
 * A tool's own name, without the prefix a harness puts on an MCP tool: Codex's
 * `mcp:<server>/<tool>`, Claude Code's `mcp__<server>__<tool>`.
 */
function bareToolName(name: string): string {
  const codex = /^mcp:[^/]*\/(.+)$/.exec(name);
  if (codex?.[1] !== undefined) return codex[1];
  const claude = /^mcp__.+?__(.+)$/.exec(name);
  if (claude?.[1] !== undefined) return claude[1];
  return name;
}

/** `gh pr create` (or its alias `gh pr new`), anywhere in a command line. */
const GH_PR_CREATE = /(?:^|[\s;&|("'`])gh\s+pr\s+(?:create|new)\b/;

/**
 * A `gh` command that prints pull-request links other than the one a create
 * opens: any other `gh pr` verb, `gh search`, `gh api`.
 */
const GH_READS_LINKS = /(?:^|[\s;&|("'`])gh\s+(?:pr\s+(?!(?:create|new)\b)[a-z]|search\b|api\b)/;

/**
 * A create's `--title`/`--body` text, which the command does not run: a body
 * that says "test with gh pr view 12" is not a second command.
 */
const GH_CREATE_TEXT = /(?:^|\s)(?:--title|-t|--body|-b)(?:\s+|=)(?:'[^']*'|"(?:[^"\\]|\\.)*"|[^\s'"]+)/g;

/**
 * A pull request's web link. `/pull/new/<branch>` (the link `git push`
 * prints) is not a pull request, and its next segment is not a number.
 */
const PULL_LINK = /https?:\/\/([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)(?![\d])/g;

/** A flag's value in a command line: `--title 'x'`, `--title="x"`, `-t x`. */
function flagValue(command: string, flags: readonly string[]): string | null {
  for (const flag of flags) {
    const pattern = new RegExp(`(?:^|\\s)${flag}(?:\\s+|=)(?:'([^']*)'|"((?:[^"\\\\]|\\\\.)*)"|([^\\s'"]+))`);
    const found = pattern.exec(command);
    if (found !== null) return found[1] ?? found[2]?.replace(/\\(.)/g, "$1") ?? found[3] ?? null;
  }
  return null;
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : null;
}

/** A link found in text, as a ref with no title, state or branch. */
export type PullRequestLink = Omit<PullRequestRef, "title" | "state" | "branch">;

function refOfMatch(m: RegExpMatchArray): PullRequestLink | null {
  const [, host, owner, name, num] = m;
  if (host === undefined || owner === undefined || name === undefined || num === undefined) return null;
  // `www.github.com` is github.com: one host, so one key.
  const bare = host.toLowerCase().replace(/^www\./, "");
  return { host: bare, owner, name, number: Number(num), url: `https://${bare}/${owner}/${name}/pull/${num}` };
}

/**
 * A pull request's web link read as a ref (host, owner, name, number and the
 * normalized `url`), or `null` when `url` does not start with one. The one
 * reading of a link every writer keys by, so a link found in a tool's output
 * and the same pull request listed by a host check are one row.
 */
export function pullRequestRefFromUrl(url: string): PullRequestLink | null {
  const m = new RegExp(`^${PULL_LINK.source}`).exec(url);
  return m === null ? null : refOfMatch(m);
}

/** The distinct pull-request links in `texts`, in first-seen order. */
function linksIn(texts: readonly string[]): PullRequestLink[] {
  const found = new Map<string, PullRequestLink>();
  for (const text of texts) {
    for (const m of text.matchAll(PULL_LINK)) {
      const ref = refOfMatch(m);
      if (ref === null) continue;
      const key = pullRequestKey(ref);
      if (!found.has(key)) found.set(key, ref);
    }
  }
  return [...found.values()];
}

/**
 * The pull request a create-pull-request tool's result describes: the
 * outermost object whose `html_url` (else `url`) is a pull request's web link.
 * `null` when no object names one.
 */
function createdPullRequestIn(output: unknown): PullRequestLink | null {
  for (const value of valuesIn(output)) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) continue;
    for (const key of ["html_url", "url"]) {
      const link = stringField(value as Record<string, unknown>, key);
      const ref = link === null ? null : pullRequestRefFromUrl(link);
      if (ref !== null) return ref;
    }
  }
  return null;
}

/**
 * GitHub's rule, for github.com and GitHub Enterprise hosts.
 *
 * A call is a create call when its command runs `gh pr create` (or `gh pr
 * new`), or when the tool is a create-pull-request tool (GitHub's MCP
 * `create_pull_request`, under any harness's prefix). The pull requests are
 * read from the call's OUTPUT, never from the arguments, so a link the agent
 * only typed is not a pull request it opened. A `gh pr view`, `gh pr list` or
 * search names links and is not a create call.
 *
 * - **`create_pull_request`** opens one pull request: the result's own
 *   `html_url` (else `url`). Its result also holds the new pull request's
 *   body, and a link the body names is not opened. A result with no such
 *   field (plain text, an error) gives its first link.
 * - **`gh pr create`** prints only the link it opened, so a command whose
 *   only link-printing `gh` verb is a create records every link in its output
 *   (a loop of creates opens several). A command that also runs `gh pr view`,
 *   `gh api` or another verb that prints links records none: the output can't
 *   be split by command, and a wrong row is never corrected. The turn-end
 *   check of the session's branch finds a pull request missed this way.
 *
 * A create that fails because the branch already has a pull request still
 * names it ("already exists: <link>"), and it counts: the session's branch has
 * it. The title and branch come from the create call's own flags or fields
 * when it set them.
 */
export const githubPullRequestRule: PullRequestRule = {
  name: "github",
  match(call) {
    const args = argumentsObject(call.arguments);
    const tool = bareToolName(call.name);
    let title: string | null = null;
    let branch: string | null = null;
    let created: PullRequestLink | null = null;
    if (tool === "create_pull_request") {
      title = stringField(args, "title");
      branch = stringField(args, "head");
      created = createdPullRequestIn(call.output);
    } else {
      // The parsed fields first, so a quoted title reads unescaped; the raw
      // arguments last, for a harness that passes a bare command string.
      const texts = typeof call.arguments === "string" ? [...stringsIn(args), call.arguments] : stringsIn(call.arguments);
      const command = texts.find((text) => GH_PR_CREATE.test(text));
      if (command === undefined || GH_READS_LINKS.test(command.replace(GH_CREATE_TEXT, " "))) return [];
      title = flagValue(command, ["--title", "-t"]);
      branch = flagValue(command, ["--head", "-H"]);
      return linksIn(stringsIn(call.output)).map((ref) => ({ ...ref, title, branch, state: "open" }));
    }
    created ??= linksIn(stringsIn(call.output))[0] ?? null;
    return created === null ? [] : [{ ...created, title, branch, state: "open" }];
  },
};

/** The default rules: GitHub's. */
export const DEFAULT_PULL_REQUEST_RULES: readonly PullRequestRule[] = [githubPullRequestRule];

/**
 * The pull requests a settled tool call names as opened, by the given rules
 * (GitHub's by default). `[]` for any item that is not a `tool_output` with
 * an output, and for any call no rule reads as a create.
 */
export function findOpenedPullRequests(
  item: RuntimeItem,
  rules: readonly PullRequestRule[] = DEFAULT_PULL_REQUEST_RULES,
): PullRequestRef[] {
  if (item.type !== "tool_output") return [];
  const tool = item as { output?: unknown; toolCall?: { name?: unknown; arguments?: unknown } };
  if (tool.output === undefined || tool.output === null) return [];
  const call: PullRequestToolCall = {
    name: typeof tool.toolCall?.name === "string" ? tool.toolCall.name : "",
    arguments: tool.toolCall?.arguments,
    output: tool.output,
  };
  const found = new Map<string, PullRequestRef>();
  for (const rule of rules) {
    for (const ref of rule.match(call)) {
      const key = pullRequestKey(ref);
      if (!found.has(key)) found.set(key, ref);
    }
  }
  return [...found.values()];
}

/** The slice of a collection ref {@link writePullRequests} uses. No `list`: it loads the whole prefix. */
export interface PullRequestCollection {
  getOptional(key: string): Promise<{ readonly state: Record<string, unknown> } | undefined>;
  upsert(key: string, update: Record<string, unknown>): Promise<unknown>;
}

/** A pull request a writer recorded for the first time: the ref, and its entry's key. */
export interface RecordedPullRequest extends PullRequestRef {
  /** The entry's key: {@link pullRequestKey}. */
  readonly key: string;
}

/** Called once per pull request a write records for the first time. */
export type PullRequestRecordedCallback = (pr: RecordedPullRequest) => void | Promise<void>;

/** What the host knows of the run that recorded a pull request, handed to its {@link PullRequestFollower}. */
export interface FollowingRun {
  /** The task the run works, when it works one: its failure or cancel ends what the follower made. */
  readonly taskId?: string;
  /** Add to that task's `metadata`, on its own board. Present with `taskId`. */
  readonly patchMetadata?: (patch: Record<string, unknown>) => Promise<unknown>;
  /** What that task's `metadata` holds now. Present with `taskId`. */
  readonly metadata?: () => Promise<Readonly<Record<string, unknown>> | undefined>;
  /** The open pull request the run was started on, so one that somebody else may have opened. */
  readonly startedOn?: number;
}

// FIX-2535 D2.
/**
 * What a host hands a coding session to act on each pull request it records
 * for the first time, in the request that records it (workforce's
 * `followPullRequest`, which subscribes the session to the pull request). Run
 * as the session's own user, in the writer's request; what it throws is a
 * status note, never a failed run. `resources` are the collections it writes,
 * declared beside the session's own so the request carries them.
 */
export interface PullRequestFollower {
  (ctx: BlockContext, pr: RecordedPullRequest, run?: FollowingRun): void | Promise<void>;
  /** A run got its checkout of a repository whose pull requests are in `repository` (`github.com/owner/name`), before its agent starts. Called at each run; what it throws is a status note. */
  readonly started?: (ctx: BlockContext, repository: string) => void | Promise<void>;
  readonly resources?: Readonly<Record<string, DeclaredResourceEntry>>;
  /**
   * Set by a follower whose follow delivers a failed check on the pull request
   * to the run's task, whoever ran the check (`githubTrustedReviewers().follow`).
   * A coding run is then told to end its turn with CI pending. Absent: a check
   * may never reach the task (a plain follow's sender screen drops an
   * untrusted bot), so the run is promised nothing.
   */
  readonly wakesOnFailedCheck?: true;
}

/** What a writer says about the refs it writes. */
export interface WritePullRequestsOptions {
  /** How they were found. */
  readonly source: PullRequestSource;
  /** The request that opened them, when the writer knows it. */
  readonly requestId?: string | null;
  readonly now?: () => number;
  // FIX-2535 D2.
  /**
   * Called once for each key this write records for the first time, after its
   * entry is written, and never for an entry that was already there. Awaited, in
   * order; what it throws, the write throws (after the entry landed).
   */
  readonly onRecorded?: PullRequestRecordedCallback;
}

/**
 * The one write path. Upserts each ref by {@link pullRequestKey}:
 *
 * - A new key is written whole, with `firstSeenAt`.
 * - An existing row keeps `requestId` and `firstSeenAt` once set; a later
 *   sighting only fills a null `title`, `branch`, `requestId` or `url`. That
 *   is what lands a repeated link, a second recorder and the branch check on
 *   one row.
 * - `state` is kept current: a sighting that names one replaces the stored
 *   one, so a read that saw the pull request merged or closed lands on the row.
 * - A `tool` sighting upgrades a `branch` row's `source`.
 * - A new key, once written, is handed to `onRecorded`.
 *
 * Writes run one after another, so two refs to one key in a call never race.
 * Throws what the store throws; a caller that must not fail on bookkeeping
 * catches it.
 */
export async function writePullRequests(
  collection: PullRequestCollection,
  refs: readonly PullRequestRef[],
  options: WritePullRequestsOptions,
): Promise<void> {
  const now = options.now ?? Date.now;
  const requestId = options.requestId ?? null;
  for (const ref of refs) {
    const key = pullRequestKey(ref);
    const sighting: Record<string, unknown> = {
      host: ref.host.toLowerCase(),
      repository: `${ref.owner}/${ref.name}`,
      number: ref.number,
      url: ref.url,
      title: ref.title ?? null,
      state: ref.state ?? null,
      branch: ref.branch ?? null,
      requestId,
    };
    const prior = (await collection.getOptional(key))?.state;
    if (prior === undefined) {
      await collection.upsert(key, { ...sighting, source: options.source, firstSeenAt: now() });
      await options.onRecorded?.({ ...ref, key });
      continue;
    }
    const update: Record<string, unknown> = {};
    for (const field of ["url", "title", "branch", "requestId"] as const) {
      if ((prior[field] === null || prior[field] === undefined) && sighting[field] !== null) update[field] = sighting[field];
    }
    if (sighting.state !== null && sighting.state !== prior.state) update.state = sighting.state;
    if (options.source === "tool" && prior.source !== "tool") update.source = "tool";
    if (Object.keys(update).length > 0) await collection.upsert(key, update);
  }
}
