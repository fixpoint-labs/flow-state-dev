/**
 * Method-aware route table for `/api/flows`, plus a transport-pattern
 * compile helper for adapter-declared routes. Routes are grouped by
 * `ParsedFlowRoute` kind so omitting a kind is a TypeScript error at the
 * table declaration. Same-length method+path overlaps resolve through
 * `path-to-regexp`'s literal-segment specificity ranking.
 */
import { match, type MatchFunction } from "path-to-regexp";
import type { ParsedFlowRoute } from "./parseFlowRoute";

type CoveredKind = Exclude<ParsedFlowRoute["kind"], "not_found">;

type Builder<K extends CoveredKind> = (
  params: Record<string, string>
) => Extract<ParsedFlowRoute, { kind: K }>;

interface RouteEntry<K extends CoveredKind = CoveredKind> {
  method: string;
  pattern: string;
  matcher: MatchFunction<Record<string, string | string[]>>;
  build: Builder<K>;
}

function entry<K extends CoveredKind>(
  method: string,
  pattern: string,
  build: Builder<K>
): RouteEntry<K> {
  return {
    method: method.toUpperCase(),
    pattern,
    matcher: match(pattern, { decode: decodeURIComponent }),
    build
  };
}

/**
 * Routes grouped by `ParsedFlowRoute` kind. The `Record<CoveredKind, ...>`
 * type forces every kind to have at least one entry — a missing kind is a
 * compile error here, not a silent 404. `execute_action` carries two
 * entries (session-bound and session-less variants) sharing one kind.
 */
const ROUTES_BY_KIND: { [K in CoveredKind]: RouteEntry<K>[] } = {
  list_flows: [entry("GET", "/", () => ({ kind: "list_flows" }))],
  capabilities: [entry("GET", "/capabilities", () => ({ kind: "capabilities" }))],
  list_sessions: [entry("GET", "/sessions", () => ({ kind: "list_sessions" }))],
  active_requests: [entry("GET", "/active-requests", () => ({ kind: "active_requests" }))],
  transcribe: [entry("POST", "/transcribe", () => ({ kind: "transcribe" }))],
  // Attachments (FIX-824): beside the session routes, addressed by the blob
  // id alone, so a reference is enough to draw a file. An upload addressed to
  // a flow is checked by that flow's own sign-in, the one its send uses.
  upload_blob: [
    entry("POST", "/blobs", () => ({ kind: "upload_blob" })),
    entry("POST", "/:flowKind/blobs", (p) => ({ kind: "upload_blob", flowKind: p.flowKind }))
  ],
  get_blob: [entry("GET", "/blobs/:blobId", (p) => ({ kind: "get_blob", blobId: p.blobId }))],
  get_session: [
    entry("GET", "/sessions/:sessionId", (p) => ({
      kind: "get_session",
      sessionId: p.sessionId
    }))
  ],
  delete_session: [
    entry("DELETE", "/sessions/:sessionId", (p) => ({
      kind: "delete_session",
      sessionId: p.sessionId
    }))
  ],
  patch_session_metadata: [
    entry("PATCH", "/sessions/:sessionId/metadata", (p) => ({
      kind: "patch_session_metadata",
      sessionId: p.sessionId
    }))
  ],
  list_session_requests: [
    entry("GET", "/sessions/:sessionId/requests", (p) => ({
      kind: "list_session_requests",
      sessionId: p.sessionId
    }))
  ],
  list_session_children: [
    entry("GET", "/sessions/:sessionId/children", (p) => ({
      kind: "list_session_children",
      sessionId: p.sessionId
    }))
  ],
  get_session_state: [
    entry("GET", "/sessions/:sessionId/state", (p) => ({
      kind: "get_session_state",
      sessionId: p.sessionId
    }))
  ],
  session_changes: [
    entry("GET", "/sessions/:sessionId/changes", (p) => ({
      kind: "session_changes",
      sessionId: p.sessionId
    }))
  ],
  user_stream: [
    entry("GET", "/users/:userId/stream", (p) => ({
      kind: "user_stream",
      userId: p.userId
    }))
  ],
  user_stream_mint: [
    entry("POST", "/users/:userId/stream", (p) => ({
      kind: "user_stream_mint",
      userId: p.userId
    }))
  ],
  check_interrupted_requests: [
    entry("POST", "/users/:userId/check-interrupted", (p) => ({
      kind: "check_interrupted_requests",
      userId: p.userId
    }))
  ],
  list_interrupted_requests: [
    entry("GET", "/users/:userId/interrupted-requests", (p) => ({
      kind: "list_interrupted_requests",
      userId: p.userId
    }))
  ],
  create_session: [
    entry("POST", "/:flowKind/sessions", (p) => ({
      kind: "create_session",
      flowKind: p.flowKind
    }))
  ],
  execute_action: [
    entry("POST", "/:flowKind/actions/:actionName", (p) => ({
      kind: "execute_action",
      flowKind: p.flowKind,
      actionName: p.actionName
    })),
    entry("POST", "/:flowKind/:sessionId/actions/:actionName", (p) => ({
      kind: "execute_action",
      flowKind: p.flowKind,
      sessionId: p.sessionId,
      actionName: p.actionName
    }))
  ],
  // FIX-2624: a user or org resource by scope and key, with no session. A read
  // answers from the store; a send is the action route with the resource
  // named where a session id goes, run by the flow its `runBy` names.
  read_scope_resource: [
    entry("GET", "/resources/:scope/:key", (p) => ({
      kind: "read_scope_resource",
      scope: p.scope,
      key: p.key
    }))
  ],
  // FIX-2624: a user or org collection's entries, by its pattern.
  list_scope_entries: [
    entry("GET", "/resources/:scope/:key/entries", (p) => ({
      kind: "list_scope_entries",
      scope: p.scope,
      key: p.key
    }))
  ],
  read_scope_entry: [
    entry("GET", "/resources/:scope/:key/entries/:entry", (p) => ({
      kind: "read_scope_entry",
      scope: p.scope,
      key: p.key,
      entry: p.entry
    }))
  ],
  send_resource: [
    entry("POST", "/resources/:scope/:key/actions/:actionName", (p) => ({
      kind: "send_resource",
      scope: p.scope,
      key: p.key,
      actionName: p.actionName
    }))
  ],
  // FIX-2624: who the caller is under one flow's sign-in.
  flow_identity: [
    entry("GET", "/:flowKind/identity", (p) => ({
      kind: "flow_identity",
      flowKind: p.flowKind
    }))
  ],
  // FIX-2623: a user or org view has no session in its address; a session
  // view runs on the one it names.
  run_view: [
    entry("POST", "/:flowKind/views/:viewName", (p) => ({
      kind: "run_view",
      flowKind: p.flowKind,
      viewName: p.viewName
    })),
    entry("POST", "/:flowKind/:sessionId/views/:viewName", (p) => ({
      kind: "run_view",
      flowKind: p.flowKind,
      sessionId: p.sessionId,
      viewName: p.viewName
    }))
  ],
  request_stream: [
    entry("GET", "/:flowKind/requests/:requestId/stream", (p) => ({
      kind: "request_stream",
      flowKind: p.flowKind,
      requestId: p.requestId
    }))
  ],
  abort_request: [
    entry("POST", "/:flowKind/requests/:requestId/abort", (p) => ({
      kind: "abort_request",
      flowKind: p.flowKind,
      requestId: p.requestId
    }))
  ],
  resume_suspension: [
    entry("POST", "/:flowKind/requests/:requestId/resume", (p) => ({
      kind: "resume_suspension",
      flowKind: p.flowKind,
      requestId: p.requestId
    }))
  ],
  answer_suspension: [
    entry("POST", "/:flowKind/requests/:requestId/answer", (p) => ({
      kind: "answer_suspension",
      flowKind: p.flowKind,
      requestId: p.requestId
    }))
  ],
  request_status: [
    entry("GET", "/:flowKind/requests/:requestId/status", (p) => ({
      kind: "request_status",
      flowKind: p.flowKind,
      requestId: p.requestId
    }))
  ],
  retry_request: [
    entry(
      "POST",
      "/:flowKind/sessions/:sessionId/requests/:requestId/retry",
      (p) => ({
        kind: "retry_request",
        flowKind: p.flowKind,
        sessionId: p.sessionId,
        requestId: p.requestId
      })
    )
  ],
  continue_request: [
    entry(
      "POST",
      "/:flowKind/sessions/:sessionId/requests/:requestId/continue",
      (p) => ({
        kind: "continue_request",
        flowKind: p.flowKind,
        sessionId: p.sessionId,
        requestId: p.requestId
      })
    )
  ],
  get_resource_content: [
    entry("GET", "/sessions/:sessionId/resources/:ref/content", (p) => ({
      kind: "get_resource_content",
      sessionId: p.sessionId,
      ref: p.ref
    }))
  ],
  get_collection_item_content: [
    // `*topic` is a wildcard in path-to-regexp v8 — required because
    // collection topics commonly contain `/` (e.g. trading-desk's
    // `memos/**` pattern uses keys like `p1/fundamentals`). A `:topic`
    // single-segment param 404s on any slash-bearing topic.
    // `stringifyParams` joins the captured array on `/` before the build
    // callback runs, so `p.topic` remains a string.
    entry(
      "GET",
      "/sessions/:sessionId/resources/:ref/*topic/content",
      (p) => ({
        kind: "get_collection_item_content",
        sessionId: p.sessionId,
        ref: p.ref,
        topic: p.topic
      })
    )
  ],
  get_resource_file: [
    entry("GET", "/sessions/:sessionId/resources/:ref/file", (p) => ({
      kind: "get_resource_file",
      sessionId: p.sessionId,
      ref: p.ref
    }))
  ],
  get_collection_item_file: [
    // `*topic`: as the item content route above.
    entry("GET", "/sessions/:sessionId/resources/:ref/*topic/file", (p) => ({
      kind: "get_collection_item_file",
      sessionId: p.sessionId,
      ref: p.ref,
      topic: p.topic
    }))
  ],
  create_collection_item: [
    entry("POST", "/sessions/:sessionId/resources/:ref", (p) => ({
      kind: "create_collection_item",
      sessionId: p.sessionId,
      ref: p.ref
    }))
  ],
  update_resource_content: [
    entry(
      "PATCH",
      "/sessions/:sessionId/resources/:ref/*topic/content",
      (p) => ({
        kind: "update_resource_content",
        sessionId: p.sessionId,
        ref: p.ref,
        topic: p.topic
      })
    )
  ],
  delete_collection_item: [
    entry("DELETE", "/sessions/:sessionId/resources/:ref/*topic", (p) => ({
      kind: "delete_collection_item",
      sessionId: p.sessionId,
      ref: p.ref,
      topic: p.topic
    }))
  ],
  list_collection_state: [
    entry("GET", "/sessions/:sessionId/resources/:ref", (p) => ({
      kind: "list_collection_state",
      sessionId: p.sessionId,
      ref: p.ref
    }))
  ],
  get_collection_item_state: [
    entry("GET", "/sessions/:sessionId/resources/:ref/*topic", (p) => ({
      kind: "get_collection_item_state",
      sessionId: p.sessionId,
      ref: p.ref,
      topic: p.topic
    }))
  ],
  get_resource_manifest: [
    entry("GET", "/sessions/:sessionId/manifest", (p) => ({
      kind: "get_resource_manifest",
      sessionId: p.sessionId
    }))
  ],

  // --- Debug endpoints (gated; see debug-routes.ts) ---
  debug_storage: [entry("GET", "/debug/storage", () => ({ kind: "debug_storage" }))],
  debug_list_stored: [entry("GET", "/debug/resources", () => ({ kind: "debug_list_stored" }))],
  debug_list_stored_records: [
    entry("GET", "/debug/resources/:flowKind/:ref/items", (p) => ({
      kind: "debug_list_stored_records",
      flowKind: p.flowKind,
      ref: p.ref
    }))
  ],
  debug_get_stored_record: [
    entry("GET", "/debug/resources/:flowKind/:ref/record", (p) => ({
      kind: "debug_get_stored_record",
      flowKind: p.flowKind,
      ref: p.ref
    }))
  ],
  debug_get_stored_content: [
    entry("GET", "/debug/resources/:flowKind/:ref/content", (p) => ({
      kind: "debug_get_stored_content",
      flowKind: p.flowKind,
      ref: p.ref
    }))
  ],
  debug_list_resources: [
    entry("GET", "/sessions/:sessionId/debug/resources", (p) => ({
      kind: "debug_list_resources",
      sessionId: p.sessionId
    }))
  ],
  debug_list_suspensions: [
    entry("GET", "/sessions/:sessionId/debug/suspensions", (p) => ({
      kind: "debug_list_suspensions",
      sessionId: p.sessionId
    }))
  ],
  debug_list_collection_items: [
    entry("GET", "/sessions/:sessionId/debug/resources/:ref/items", (p) => ({
      kind: "debug_list_collection_items",
      sessionId: p.sessionId,
      ref: p.ref
    }))
  ],
  debug_get_resource_content: [
    entry("GET", "/sessions/:sessionId/debug/resources/:ref/content", (p) => ({
      kind: "debug_get_resource_content",
      sessionId: p.sessionId,
      ref: p.ref
    }))
  ],
  debug_get_collection_item_content: [
    entry(
      "GET",
      "/sessions/:sessionId/debug/resources/:ref/*topic/content",
      (p) => ({
        kind: "debug_get_collection_item_content",
        sessionId: p.sessionId,
        ref: p.ref,
        topic: p.topic
      })
    )
  ]
};

const FLAT_ROUTES: RouteEntry[] = (
  Object.values(ROUTES_BY_KIND) as RouteEntry[][]
).flat();

/**
 * Every entry in the route table as `{ kind, method, pattern }`, in declaration
 * order. Exists so a test can cover every route of some class without
 * restating the table (the user-route scoping test derives its route set from
 * this plus `routeSubject`). Module-level only: not re-exported from
 * `routes/index.ts`, so not part of the package's public API.
 */
export function listFlowRoutes(): ReadonlyArray<{
  kind: CoveredKind;
  method: string;
  pattern: string;
}> {
  return (Object.entries(ROUTES_BY_KIND) as [CoveredKind, RouteEntry[]][]).flatMap(
    ([kind, entries]) => entries.map((route) => ({ kind, method: route.method, pattern: route.pattern }))
  );
}

/**
 * Resolves a method+path pair to the canonical `ParsedFlowRoute`. Returns
 * `{ kind: "not_found" }` when no entry matches. Iteration order matches
 * `ROUTES_BY_KIND` declaration order; same-method same-length overlaps are
 * disambiguated by literal-segment specificity (handled by
 * `path-to-regexp`).
 */
export function matchFlowRoute(method: string, path: string): ParsedFlowRoute {
  const upperMethod = method.toUpperCase();
  for (const route of FLAT_ROUTES) {
    if (route.method !== upperMethod) continue;
    const result = route.matcher(path);
    if (result === false) continue;
    const params = stringifyParams(result.params);
    return route.build(params);
  }
  return { kind: "not_found" };
}

/**
 * Compiles a transport-adapter route pattern (`:param` and trailing `*`) to
 * a path-to-regexp matcher. Adapter routes historically expose the catch-all
 * remainder as `params.rest` — joined by `/`. Preserve that contract: when
 * the legacy pattern ends in `/*`, rewrite to `/*rest` and join the captured
 * segment array on match.
 */
export function compileTransportPattern(
  pattern: string
): MatchFunction<Record<string, string | string[]>> {
  const normalized = (pattern.startsWith("/") ? pattern : `/${pattern}`).replace(
    /\/\*$/,
    "/*rest"
  );
  return match(normalized, { decode: decodeURIComponent });
}

/**
 * Match an adapter route by precompiled matcher; returns the params bag
 * with array-valued catch-all params joined on `/` (legacy contract).
 */
export function matchTransportRoute(
  matcher: MatchFunction<Record<string, string | string[]>>,
  pathname: string
): Record<string, string> | null {
  const result = matcher(pathname);
  if (result === false) return null;
  return stringifyParams(result.params);
}

function stringifyParams(
  params: Record<string, string | string[] | undefined>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    out[key] = Array.isArray(value) ? value.join("/") : String(value);
  }
  return out;
}
