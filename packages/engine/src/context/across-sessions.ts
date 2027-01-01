/**
 * `ctx.resources.acrossSessions()`: a run's session-scoped collections read
 * across every session its owner has, one store query a page.
 *
 * - **The owner rule is split at the query.** The store's query joins the
 *   rows to the sessions table on the whole owner (user, organization and
 *   tenant, `ResourceStateStore.listAcrossSessions`). What a query can't
 *   decide runs per row after it: the admission `ctx.resources.at` makes
 *   (`namedRecordAdmission`), on the session columns the query read, so a page
 *   costs no session read. A session it refuses is left out as though it held
 *   nothing.
 * - **Paging is the pending-suspensions read's.** A page reads one row past
 *   its size; `next` marks the last row the store returned, never the last
 *   one shown, so a page can be short, even empty, while `next` is set, and a
 *   listing ends only when `next` is absent.
 * - **The cursor is plain.** It is the last entry read, `[session, key]` as
 *   base64url JSON, the session by its bare id (as an entry names it) and
 *   resolved again in the caller's own tenant. It needs no seal: every page is
 *   joined on the run's own owner and admitted per session, so an edited
 *   cursor can only skip or repeat the caller's own entries. It can name the session of an entry the
 *   admission dropped: a session of the same owner.
 * - **A filter is the row's key or a declared index.** Either is answered in
 *   the store's query; a field with no declared index is refused, never
 *   filtered after the read. Every row an index filter returns is checked
 *   against the index, as `findBy` checks each hit: a session whose index is
 *   not built yet answers every entry, and the check keeps the right ones.
 * - **The fence.** A turn a webhook delivery started can't call it.
 */
import {
  canonicalIndexValue,
  canonicalIndexValues,
  declaredIndexes,
  getPatternPrefix,
  matchesPattern,
  type AcrossSessionsCollection,
  type AcrossSessionsListQuery,
  type AcrossSessionsPage,
  type AcrossSessionsEntry,
  type JsonObject,
  type ResourceCollectionConfig
} from "@flow-state-dev/core/types";
import { cloneValue } from "@flow-state-dev/core/helpers";
import type { DeliveryOrigin } from "../execution/delivery-origin";
import { FlowStateConfigError } from "../errors/flow-error";
import { ownerKeyAdmits } from "../resources/owner-private";
import { resolveSessionStorageKey, toBareSessionId } from "../stores/scope-keys";
import type { AcrossSessionsOwner, AcrossSessionsQuery, ResourceStateStore } from "../stores/types";
import { namedRecordAdmission, UntrustedReachError, type NamedSessionAdmission } from "./named-session";

/** The most rows a page answers. */
const ACROSS_SESSIONS_PAGE = 50;

/** What one run's read across sessions is built from: every field from the run, never a payload. */
export type AcrossSessionsInputs = {
  /** The run's session-scoped stored collections, by accessor. */
  configs: Readonly<Record<string, ResourceCollectionConfig>>;
  store: ResourceStateStore;
  /** The admission `ctx.resources.at` makes, for this run. */
  admission: NamedSessionAdmission;
  /** The run's owner: its principal's user, organization and tenant. */
  owner: AcrossSessionsOwner;
  /** Who reads, for an owner-private collection's fence. */
  actorUserId: string;
  /** The run's delivery origin: a fenced run can't read across sessions. */
  origin: DeliveryOrigin | undefined;
  /** Whether rows under `prefix` are kept per lineage, not per session. */
  sharesLineage: (prefix: string) => boolean;
  /** In a view: record the read of `config`, so its watchers hear the owner's change topic for it. */
  record?: (config: ResourceCollectionConfig) => void;
};

/** An `after` that is not a cursor this read hands back. */
export class AcrossSessionsCursorError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("This `after` is not a cursor this read handed back. Start the listing again without it.", options);
    this.name = "AcrossSessionsCursorError";
  }
}

/** The position a cursor marks: the last stored entry a page read, its session by bare id. */
type CursorPosition = { session: string; key: string };

/** `position` as a cursor: base64url JSON `[session, key]`. */
function encodeCursor(position: CursorPosition): string {
  return Buffer.from(JSON.stringify([position.session, position.key]), "utf8").toString("base64url");
}

/** The position `cursor` marks. */
function decodeCursor(cursor: unknown): CursorPosition {
  if (typeof cursor !== "string" || cursor.length === 0) throw new AcrossSessionsCursorError();
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch (error) {
    throw new AcrossSessionsCursorError({ cause: error });
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) throw new AcrossSessionsCursorError();
  const [session, key] = parsed as [unknown, unknown];
  if (typeof session !== "string" || typeof key !== "string") throw new AcrossSessionsCursorError();
  // No stored key holds a NUL, and Postgres refuses one in a text parameter.
  if (session.length === 0 || session.includes("\u0000") || key.includes("\u0000")) throw new AcrossSessionsCursorError();
  return { session, key };
}

// ---------------------------------------------------------------------------
// The read
// ---------------------------------------------------------------------------

type Filter =
  | { kind: "none" }
  | { kind: "key"; key: string }
  | {
      kind: "index";
      name: string;
      stored: string;
      value: string | undefined;
      check: (key: string, state: JsonObject) => boolean;
    };

/** The filter `where` asks for, checked against `config`'s declarations. */
function filterOf(config: ResourceCollectionConfig, where: AcrossSessionsListQuery["where"]): Filter {
  if (where === undefined) return { kind: "none" };
  if (!("key" in where) && !("index" in where)) return { kind: "none" };
  if ("key" in where) {
    if (typeof where.key !== "string" || where.key.length === 0) throw new TypeError("`where.key` is an entry's key, as an entry read across sessions names it");
    return { kind: "key", key: where.key };
  }
  const index = declaredIndexes(config).find((declared) => declared.name === where.index);
  if (index === undefined) {
    throw new Error(
      `Collection "${config.pattern}" declares no index "${String(where.index)}": a read across sessions filters only by ` +
        "the row's key or a declared index. Declare it in the collection's `indexes` to filter on it."
    );
  }
  const value = canonicalIndexValue(where.value);
  return {
    kind: "index",
    name: index.name,
    stored: index.stored,
    value,
    check: (key, state) => value !== undefined && canonicalIndexValues(index.value(key, state as never)).includes(value)
  };
}

/**
 * The one session `where` narrows the read to, by its bare id: answered in the
 * store's query, still joined on the owner and admitted per row, so a session
 * the caller can't reach answers an empty page, as one holding nothing does.
 */
function sessionOf(where: AcrossSessionsListQuery["where"]): string | undefined {
  if (where === undefined || !("session" in where) || where.session === undefined) return undefined;
  if (typeof where.session !== "string" || where.session.length === 0) {
    throw new TypeError("`where.session` is a session's id, as `ctx.resources.at({ session })` takes it");
  }
  return where.session;
}

/** The reads one run makes across its owner's sessions, by accessor. A held read (`HELD_SESSION_SEAM`) passes no `origin`. */
export function createAcrossSessions(inputs: AcrossSessionsInputs): Record<string, AcrossSessionsCollection> {
  const admit = namedRecordAdmission(inputs.admission);
  const handles: Record<string, AcrossSessionsCollection> = Object.create(null);
  for (const [accessor, config] of Object.entries(inputs.configs)) {
    handles[accessor] = { list: (query) => listPage(inputs, admit, config, query) };
  }
  return handles;
}

async function listPage(
  inputs: AcrossSessionsInputs,
  admit: ReturnType<typeof namedRecordAdmission>,
  config: ResourceCollectionConfig,
  query: AcrossSessionsListQuery | undefined
): Promise<AcrossSessionsPage<JsonObject>> {
  if (inputs.origin !== undefined) throw new UntrustedReachError();
  const filter = filterOf(config, query?.where);
  const session = sessionOf(query?.where);
  const rawPrefix = getPatternPrefix(config.pattern);
  const keyPrefix = rawPrefix === "" ? "" : `${rawPrefix}/`;
  if (inputs.sharesLineage(keyPrefix)) {
    throw new Error(
      `Collection "${config.pattern}" keeps rows per lineage, not per session, so it can't be read across sessions.`
    );
  }
  const read = inputs.store.listAcrossSessions;
  if (read === undefined) {
    throw new FlowStateConfigError("This app's resource-state store can't read across sessions: it has no `listAcrossSessions`.");
  }
  // Heard however few rows it answers: a row filed later, in any session, is a change to it.
  inputs.record?.(config);
  if (filter.kind === "index" && filter.value === undefined) return { entries: [] };
  const { owner } = inputs;
  const cursor = query?.after === undefined ? undefined : decodeCursor(query.after);
  // Resolved in the caller's own tenant, so a cursor can't point into another's.
  const after = cursor === undefined ? undefined : { sessionKey: resolveSessionStorageKey(cursor.session, owner.tenantId), key: cursor.key };
  const request: AcrossSessionsQuery = {
    owner,
    keyPrefix,
    ...(session !== undefined ? { session: resolveSessionStorageKey(session, owner.tenantId) } : {}),
    ...(filter.kind === "key" ? { key: filter.key } : {}),
    ...(filter.kind === "index" ? { index: { collection: config.pattern, index: filter.stored, value: filter.value! } } : {}),
    ...(after !== undefined ? { after } : {}),
    limit: ACROSS_SESSIONS_PAGE + 1
  };
  const stored = await read.call(inputs.store, request);
  const page = stored.slice(0, ACROSS_SESSIONS_PAGE);
  // One admission per session the page holds, never per row.
  const verdicts = new Map<string, Promise<boolean>>();
  const admitted = (sessionKey: string, session: (typeof page)[number]["session"]): Promise<boolean> => {
    let verdict = verdicts.get(sessionKey);
    if (verdict === undefined) {
      verdict = admit(toBareSessionId(sessionKey, owner.tenantId), { id: sessionKey, ...session });
      verdicts.set(sessionKey, verdict);
    }
    return verdict;
  };
  const entries: AcrossSessionsEntry<JsonObject>[] = [];
  for (const read of page) {
    if (!matchesPattern(config.pattern, read.key)) continue;
    if (!ownerKeyAdmits(config, read.key, inputs.actorUserId)) continue;
    if (filter.kind === "index" && !filter.check(read.key, read.state)) continue;
    if (!(await admitted(read.sessionKey, read.session))) continue;
    entries.push(
      Object.freeze({
        session: toBareSessionId(read.sessionKey, owner.tenantId),
        key: read.key,
        value: Object.freeze(cloneValue(read.state)) as JsonObject
      })
    );
  }
  // `next` marks the last row the store returned, never the last one shown,
  // so paging neither stalls on dropped rows nor skips the rows after them.
  const last = page.at(-1);
  return stored.length > ACROSS_SESSIONS_PAGE && last !== undefined
    ? { entries, next: encodeCursor({ session: toBareSessionId(last.sessionKey, owner.tenantId), key: last.key }) }
    : { entries };
}
