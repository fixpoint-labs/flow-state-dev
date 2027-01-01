# Authentication

Authentication for flows resolves a *principal* — the caller identity the
runtime keys state and resources by — from whatever the inbound transport
hands the host. The framework owns the contract; the host owns credential
verification. The framework stores no secrets.

This is the foundation that lets one runtime accept browser sessions, MCP
clients, webhooks, and scheduled jobs without the flow changing. Wiring
patterns live in
[Authentication](../../apps/docs/docs/server/authentication.md).

---

## Contract

A `ResolvePrincipalFn` is `(context: PrincipalResolutionContext) =>
ResolvedPrincipal | { userId?: string; orgId?: string } | null` (or a
Promise of the same). `PrincipalResolver` is an alias of that function
on the engine side.

`context.request` is set for HTTP-shaped transports. Non-HTTP transports
use `context.envelope` and `context.rawBody`. A resolver you write must
**never** treat `body.userId` as the principal — that is BP-031, and it
is the reason the hook exists: identity has to come from something the
caller cannot set.

The framework's own default is the deliberate exception.
`defaultBodyUserIdPrincipalResolver` reads `body.userId` and returns it as
the principal. It does **not** read `body.orgId` — the body is
caller-controlled, so it is not a source an organization may come from
(BP-031). An app on this resolver runs under the reserved `DEFAULT_ORG_ID`
instead, and a body still carrying `orgId` is ignored with a once-per-host
warning. It is there for early development and the framework's tests, not as
a security boundary — an app still on it is unauthenticated, and the
guarantee above does not apply to it. Every host refuses to serve such an app
on the network, whatever `NODE_ENV` is, including when it is unset. `serve()`
throws before listening on a non-loopback host and runs the same check on each
later request, so a flow registered after startup is refused too. Loopback
hosts stay exempt. A host whose resolver refuses unknown callers still lets its
schedule tick in: `createSchedulerPrincipalResolver`
(`@flow-state-dev/engine/internal`) answers only on the scheduled source, with
`CRON_SECRET` as the scheduler, and returns `null` elsewhere, after
`ensureCronSecret()` has made a `CRON_SECRET` for a process started without
one. Lambda, Vercel (including bare and Next composition
handlers), and Next answer 500 with a generic body and log the flow kinds once
per handler instance. Host options accept `allowUnauthenticated: true` as an
explicit override; fsdev passes its `--allow-unauthenticated` flag through to
`serve()`.

These hosts share engine's detection: a flow counts as unauthenticated when the
resolver the routes would pick for it (its own, else the host-level
`resolvePrincipal`) is the default. This narrow safety rail does not inspect a
custom resolver's implementation.
Everything below that speaks
of a "configured" or "custom" resolver means one that is not this
default.

`defineFlow` accepts the hook on `authentication`:

```ts
defineFlow({
  kind: "billing",
  authentication: {
    resolvePrincipal: async (ctx) => readSession(ctx.request),
    requireUser: true,
  },
});
```

`requireUser` defaults to `true`: after the resolver and `defaultUserId`
fallback, a missing `userId` is rejected. Set `false` to opt the flow out
of user-scope identity.

The resolved principal — not `userId` alone — is what the runtime scopes
by. `userId` is the sole authority for session *ownership*. Resource
scoping is keyed per scope:

| Scope | Key |
|---|---|
| `session` | the session id, namespaced to `${tenantId}:${sessionId}` when the request carries a tenant (`resolveSessionStorageKey`) |
| `user` | `<userId>:~org:<orgId>`, the user's cell in the session's bound org (`resolveUserStorageKey`) |
| `org` | the session's bound `orgId`, taken from `principal.orgId` at session creation |

User- and org-scoped resources append `:<flow id>` to that key
(`<userId>:~org:<orgId>:<flow id>`, `<orgId>:<flow id>`) when the resource is flow-isolated — the registered **instance**, so
two copies of one collection definition isolate from each other too. The
identity above is still what that bucket is derived from, and an instance id
is a storage coordinate, never an authorization.

A custom resolver therefore owns the org boundary as well as the user one,
and it may not decline it. Returning no `orgId`, a blank one, one that is not
well-formed Unicode (a lone UTF-16 surrogate), or the reserved
`DEFAULT_ORG_ID` is refused with `401` — organization is unconditional, so
there is no configuration under which a configured resolver may omit it. Org
binding is fixed at session creation and immutable after: a later request
claiming a different `orgId` is rejected with `OrgBindingMismatchError` rather
than rebinding the session. Derive `orgId` from the same trusted source as
`userId` — BP-031 covers it identically.

---

## Resolution order

1. **Transport-level** — the inbound transport already resolved a
   principal (scheduled, MCP, webhook, voice). Those adapters call
   `host.resolvePrincipal` with their own context; they do not implement
   a second auth path.
2. **Flow-level** — `defineFlow({ authentication: { resolvePrincipal } })`.
   Takes precedence over the host-level fallback when present
   (`pickPrincipalResolver`).
3. **Host-level** — `createFlowApiRouter({ resolvePrincipal })` /
   `createFlowState({ resolvePrincipal })`. Fallback for flows that omit
   a flow-level resolver.
4. **`defaultUserId`** — if the chosen resolver returns no `userId` and
   the flow sets `authentication.defaultUserId`, that value is used.
5. **`requireUser`** — still no `userId` and `requireUser !== false` →
   401.

[BP-031](../contributing/best-practices.md#bp-031-never-make-authorization-or-control-flow-decisions-from-caller-controllable-input)
applies to every path: a resolver that returns `body.userId` is a
security hole. The scheduled-actions adapter is the reference
implementation — it resolves from a server-side resource, never from the
request body.

### The run's principal: `resolvedBy` and the owner (FIX-2942)

`host.resolvePrincipal` returns the one principal a run carries
(`Principal`, `context/principal.ts`): `{ userId, orgId, tenantId,
resolvedBy }`. It is set once, at the door, and dispatch, sub-flows, owner
runs, wakes, schedules and webhooks carry it unchanged (the envelope, the
`DispatchEnvelope`, the request record). A recovery retry runs under the
original request's `resolvedBy` (a record from before it: none).

Nothing on the principal or on a session says whether a person or a machine
stands behind a run. A run in a session a host opened, a schedule's fire and
a person's turn are all judged by the same owner chain. Schedules that fall
back to the gateway principal, or name it, share one owner on purpose and
reach each other's sessions; a schedule naming a real person runs as that
person. A `principalKind` field on a stored session or request record, from
an earlier build, is ignored on read.

- **`resolvedBy`** is the identity of the resolver that answered, with the
  settings the host applied to its answer (`principalResolverIdentity`): the
  key the HTTP list resolves once per. A named reach into a session whose flow
  has its own resolver is admitted only when that identity equals the
  principal's `resolvedBy`; absent on either side matches nothing.
- **One owner comparison** (`principalOwns`): user, organization and tenant,
  exact. The session and request routes, the view host rule, the own-resolver
  verdict and a block's named reach all call it. A request record from
  before organizations is never given its session's org: nothing says which
  incarnation of the session wrote it, and the id may have been deleted and
  taken again, in another org. So it is refused at every entry point
  (BR-14). Its owner (same user and tenant) gets `409 migration-required`
  from every request route (status, stream, abort, retry, continue, resume,
  answer) and from an action that reuses its id: the HTTP action route keeps
  the owner's id and the request-id claim refuses it (`assertRequestOwner`,
  `UnattributedOrgError`), with nothing written. Anyone else gets the
  unknown-id answer, and the request listings withhold it. Where nothing
  authenticates, the guard checks nothing, so each request route and listing
  refuses it itself (`unattributedRequestResponse`; retry, continue and
  resume answer one they never run again, such as a webhook's, as an unknown
  id first: `loadReentrableRequest`). A session stored with
  no organization is refused the same way, whether or not anything
  authenticates: `409 migration-required` from every route that reads or
  writes it by its id (`refuseUnattributedRecord`, `resolveOwnerFlow`), and an
  action or view on it fails before its block runs. Only the debug routes, a
  diagnostic, still read one. No migration is built; such data is reset.

---

## Scope: the whole `/api/flows` surface

`resolvePrincipal` runs on **every** HTTP request that hits `/api/flows`
except the exempt routes below, not just action invocations. The same
principal is the authority for session listings, session fetch, and
`create_session`. This is the contract that closes the session-enumeration
hole: a listing endpoint that skipped the resolver would leak every
session on the host.

`packages/engine/src/routes/route-auth.ts` implements this section.
The route/subject/owner table here is the contract that file follows.


### Untrusted input has its own path (tenet 8)

The owner check is the boundary on the path that acts for a user, and that
path stays plain: it carries the principal, compares owners, and reads the
marks the doors attached. It does not inspect content, and it grows no
special cases for where a run started. Input a stranger wrote enters
through a door of its own, which judges the sender and the content and, when
the work it starts should reach less than the owner could, attaches a mark
every run it starts carries. Today that door is the webhook transport: the
delivery's origin (`readDeliveryOrigin`) holds the delivery's runs to their
own session through `fenceNamedReach` (`state-and-scopes.md` → "Reaching
another session's resources"). The mark follows dispatches and the wakes such
a run owes. A message or a task keeps its own, on its record, and the run it
starts is stamped from that (`DispatchSpec.outside`), however the text arrived. See
`docs/philosophy.md` tenet 8.

### The route-auth subject

`routeSubject` maps every `/api/flows` route to the thing it addresses.
The switch is exhaustive over `ParsedFlowRoute["kind"]`.

| Subject | Routes | Owner / resolver |
|---|---|---|
| `exempt` | `list_flows`, `capabilities`, `execute_action`, `read_scope_resource`, `list_scope_entries`, `read_scope_entry`, `send_resource`, `flow_identity`, `debug_list_stored`, `debug_list_stored_records`, `debug_get_stored_record`, `debug_get_stored_content` | No owner check. The four `debug_*` reads of stored user and org resources pass the debug gate, then read each flow's cells as that flow's own resolver names the caller (`debug-stored.ts`); a flow that refuses the caller shows nothing. `execute_action` resolves its own principal in the action handler. The five no-session routes (FIX-2624, [resources](./resources-and-client-data.md#user-and-org-resources-with-no-session)) resolve theirs in `scope-routes.ts`: a direct read (of a resource or a collection's entries) and a resource send through the resolver of the flow that declares the resource, the identity read through its path's flow, never the host's fallback, the body, the query or a header. Only the development resolver reads the request's `userId`. A send then runs as `execute_action` with that principal, in the writer's write session. No route takes a write session id or the default write flow's address from a client (`reserved-addresses.ts`, ahead of this guard; the host refuses both on any transport's dispatch too), and a write record (its session, its requests) answers to the declaring flow's resolver, read off the record's own session id (`writeRecordGovernor` in `ownerFlowOf`), never the host's fallback. Listings never show one. `list_flows` stays exempt: when the registry holds an owner pin it resolves the caller for each pinned instance through that instance's effective resolver (its own `authentication.resolvePrincipal`, otherwise the host's, the same precedence the doors use), and omits the instance when that resolver refuses the caller or the caller does not match its pin. A credential one instance's resolver accepts never lists another instance. Instances that share a resolver and its `requireUser` / `defaultUserId` settings are resolved once per request, at the first such instance's address. An anonymous caller sees unpinned flows only. The route does not answer 401. |
| `session` | session CRUD, state, resources, debug-on-session | Owner is the stored session's `userId`. Flow comes from `session.flowKind`. A missing session is not an auth error — the handler 404s. Another user's session gets that same 404 from the guard (`sessionHidden`; a debug route applies its own gate first), so the answer never says the id is in use. An organization mismatch for the session's own user is 403. The guard returns the session record it checked (`session`, `null` when it found none). Every session-addressed route answers 404 when its own read of the session is not that record: deleted and created again since, or created after the guard found none (`loadCheckedSession`). `test/checked-session-routes.test.ts` derives the session-addressed set from this classification and fails until a new route has a row there, so a route cannot ship without the compare. A session's reads of its requests (the listing, the snapshot with items, the changes read) keep to the session's own flow kind, and its owning instance when the session records one (`sessionRequestScope`), so the flow that admitted the caller never serves another flow's requests or items. The history a run in the session loads for its model (`createExecutionContext`) uses the same filter, so a legacy session holding another flow's, a peer instance's or another user's run never hands it to a model. The child runs the session changes read lists are scoped by the parent's owner, organization and tenant, not its flow (`parentIdentity`), so work handed to another flow still shows. |
| `request` | stream, abort, retry, continue, status, resume | Owner is the request record's `userId` (or the in-flight `activeRequests` entry when the record is not persisted yet). On every request route, another user's request, or a request another organization owns, gets the answer that route's handler gives an unused id: `unknownRequestResponse` for status, retry, continue, resume and abort; `unknownRequestStreamResponse` for the stream (an empty 200 when the caller sent a resume cursor). Each control handler also answers another tenant's request that way (`callerReachesRequest`). The guard hides another user's request before any held `migration-required` refusal, which stays its owner's to hear, and retry, continue and resume answer a request whose source is not open to public re-entry that way too (`public-reentry.ts`). With no record and no in-flight entry, nothing names an owner, so in an app that authenticates the stream answers every caller as an unused id rather than replaying an event log that outlived its record. |
| `flow` | `create_session` | No record yet. The authenticated caller becomes the owner. Flow comes from the URL. An id already in use answers 409 whoever holds it, the one route where a session id shows it is taken. `upload_blob` addressed to a flow (`POST /:flowKind/blobs`) is this subject too: there is no owner yet, so it is authentication only, by the flow's own resolver, and the file is held for the principal that flow's sends resolve. |
| `blob` | `get_blob` | A stored file is checked as the session that owns it (`blobSessionId`): whoever can read that session can read the file. A file no session owns (still held for its uploader), a file in another tenant's namespace, a missing owning session, and every refusal the session check would give (another user's session, another organization's) all answer `unknownBlobResponse`, a 404 that names neither the session nor its owner. The read handler runs the same lookup again, since an app where nothing authenticates skips the guard, and serves the bytes only when the session's owner also uploaded the file (`readableIn`), so a claim that lands in a session id reborn under another person is never read by them. A file a person's own scope keeps (`userBlobOwner`, a task's brief) has no session: it is checked against its user (`blobUserScope`), the file's uploader, in user and organization, under the resolver of the flow instance its owner key names as the keeper, so an app that authenticates only on its flows still verifies the caller. Another caller, an anonymous one included, and a file whose keeping flow is no longer registered all get the same 404. |
| `user` | `user_stream`, `user_stream_mint`, `check_interrupted_requests`, `list_interrupted_requests` | Owner is the `userId` in the path. There is no stored record to read an organization or tenant from, so the guard compares neither and each handler scopes its own rows: `check_interrupted_requests` sweeps only entries in the caller's tenant (`tenantMatches`) and, when a principal is resolved, the caller's organization. `user_stream_mint` (FIX-2428, `POST /users/:userId/stream`) runs each session topic through the `session_changes` check on its own request and drops a refused or missing one alike; it fills user and org topics from the principal, and gives an anonymous caller in an app where some flow authenticates neither. `user_stream` is the socket a host takes as an upgrade; through the router it answers 426 and has no rows, and its socket hears only topics a ticket from the mint names, for the path's user. A test enforces this in two stages (`packages/engine/test/user-route-scoping.test.ts`). First, every route the guard classifies as `user`, and every `/users/:userId/...` path, must have an entry in the engine's user-route scoping table; a route without one fails the suite. Second, each entry says how to seed, call and observe its route, and the test runs it through the router as the owner, then as a caller from another organization, another tenant and, in a mixed app, an anonymous caller. The owner's call must see its row; any other caller seeing or changing a row fails. A route that is not built yet must answer 501; building it means replacing that pin with a real entry. |
| `host` | `list_sessions`, `active_requests`, `transcribe`, `upload_blob` on the host path (`POST /blobs`) | No single owner. An upload is held for the caller the host resolver returns (with no resolver, the `userId` query parameter). The handler scopes rows to the caller. A listed row owned by an instance with its own `authentication.resolvePrincipal` is judged by that resolver, the one its doors use: shown only when it accepts the caller, the row's `userId` and `orgId` are the principal it returns, and a pinned instance's pin admits that principal. One instance's resolver accepting a credential says nothing about another instance's rows; each is judged by its own resolver. Instances that share a resolver and its `requireUser` / `defaultUserId` settings are resolved once per request, at the first such instance's address. |

An owner-pinned instance is registered with `register(flow, { pin })`, where the pin is `{ orgId, userId? }`. The registering code supplies the pin; it never comes from the address. Workforce pins every instance it hires this way, and its `registerHiredWorker` refuses one that arrives with no pin. `create_session` and a session-less `execute_action` compare the caller to the pin before the acknowledgement and answer a mismatch with `404 Unknown flow`, the same sentence an address this process does not hold gets. An internal dispatch to a pinned instance is refused at the dispatch seam, before a child session is written: a sending principal outside the pin gets `flow-not-found`, the same refusal an unregistered address gets (see [Dispatched Work](./dispatched-work.md)). Execution admission is the backstop. Every run, including resume and retry, compares the bound session to the pin before any block and throws `InstancePinMismatchError` on a mismatch. Its `reason` is `"owning-org"` or `"owning-user"`, the half of the pin the caller missed; the organization is compared first. An instance registered without a pin stays shared.

The comparison uses the principal the host resolved. On the framework default resolver the runtime supplies `DEFAULT_ORG_ID` as that principal's organization, so an instance pinned to `DEFAULT_ORG_ID` (a worker hired with no resolver in play, for instance) admits callers on a host where neither the instance nor the host configures a resolver, and an instance pinned to any other organization answers `404 Unknown flow` there, even for its owner. A configured resolver can never return `DEFAULT_ORG_ID` (401), so a default-org pin admits no caller once one applies. For any other pin, install a resolver that verifies the organization where the instance is resolved: at the host when every flow authenticates, or on the instance itself (its `authentication.resolvePrincipal`) in a mixed app whose other flows stay on the development default. A host resolver that merely delegates to the default does not work, because the engine recognises the development default by the resolver it runs (`isDefaultBodyUserIdPrincipalResolver`), not by the principal it returns: a tokenless caller then gets 401 on actions (no verified organization) and on the management routes and listings (enforcement switches on). With the resolver on the instance, the flow catalog lists it to a caller that resolver admits and the pin matches, because the catalog resolves each pinned instance through its own resolver, as the doors do. The host listings (`list_sessions`, `active_requests`) show its sessions and in-flight requests to the same caller, because they judge each of its rows through its resolver too. The pin picks no storage key: the instance keeps a person's user data in their cell in the run's org, which admission has already checked is the pin's ([State and Scopes](./state-and-scopes.md#the-per-org-user-cell)).

Enforcement is off when the host resolver is the framework default **and**
no registered flow configures its own resolver. A flow-scoped route whose
effective resolver is still the default is treated as open.

When a `host` or `user` route has no governing resolver in a **mixed
app** (some flows authenticate, the host-level fallback is the default),
the guard does not refuse the route. It returns `anonymousFlowIds` —
the set of flow **instance ids** that do **not** configure their own
resolver — and the handler withholds rows whose recorded owner
(`flowId`, or the singleton its `flowKind` implies for a legacy row) is not
in that set. Instance ids, not kinds: two instances of one collection can
authenticate differently, and an anonymous member must not expose its
authenticating sibling's rows. `anonymousFlowIds` is that computed set, not
a `createFlowApiRouter` option. The two listings judge a row owned by an
instance with its own resolver through that resolver instead (see the `host`
row above), so the caller it names as the row's owner sees it.
`check_interrupted_requests` does not, and leaves those rows alone.

A mixed app that wants listings scoped to a real caller must set a
host-level `resolvePrincipal`. Without one, the listing stays up for the
open flows, and shows an authenticated instance's rows only to the caller
that instance's resolver names as their owner.

With a host-level resolver, `list_sessions` scopes its store query to the
host's principal. When an instance with its own resolver names the caller
as someone else, the query runs unscoped and every row is judged in the
handler instead, so a page can come back shorter than `limit`, as the
anonymous listing's can. In an unscoped query the `userId` query parameter
becomes the store filter, and the rows it returns are still judged
afterwards. A caller the host resolver refuses still gets 401
on the listings, whatever an instance's own resolver would say.

### `create_session` is not a bypass

`POST /api/flows` (`create_session`) is a `flow` subject. It is guarded
by that flow's resolver, same as an invoke. A flow with a configured
resolver rejects an unauthenticated `create_session` the same way it
rejects an unauthenticated invoke.

When a principal exists, the new session's `userId` comes from that
principal, never from `body.userId`. `body.userId` is only the identity
on apps still using the framework default resolver.

---

## `requireUser: false`

`requireUser: false` opts the flow out of user-scope identity.
`defineFlow` throws at registration if the flow also declares
`user.stateSchema`, a `user.client` projection, or any user-scoped
resource. The runtime has nowhere to route those reads and writes
without a principal.

It is not restricted by `FlowKind`. Webhooks and scheduled jobs that
legitimately have no end user are the usual callers.

**Opting out of user identity does not opt out of needing a `userId`.**
The runtime still stamps one onto `RequestRecord.userId`,
`ActiveRequestEntry.userId`, and the rest of its request bookkeeping, so
a `requireUser: false` flow must still name a technical principal: either
return a `userId` from `resolvePrincipal`, or set
`authentication.defaultUserId`. Configuring neither is a configuration
mistake, and `host.resolvePrincipal` rejects every request to that flow
with a **500** naming it — not a 401, because the caller did nothing
wrong.

```ts
defineFlow({
  kind: "stripe-webhook",
  authentication: {
    requireUser: false,
    defaultUserId: "system",       // required — nothing else supplies one
    resolvePrincipal: ({ rawBody, request }) => {
      verifySignature(rawBody, request);
      return null;                 // defaultUserId ("system") fills in
    },
  },
  actions: { /* ... */ },
});
```

---

## One spelling: `authentication.requireUser`

`requireUser` lives only inside `authentication`. A top-level
`requireUser` on `defineFlow(...)` or on an instance's options is refused
by name: it is typed `never`, and `defineFlow` (or the mint) throws an
error saying to set `authentication: { requireUser }` instead.

---

## Serving on a network: the guard and the host's sign-in

Two checks stand between a server and a network, and they answer different
questions.

- **The network guard** (`assertNetworkBindIsAuthenticated`, run by
  `serve()` before it listens and again per request) asks whether a served
  flow would run on the default resolver, which takes the caller's
  `body.userId`. Off loopback it refuses that one resolver; a constant
  resolver, or one that reads a header or the body, passes it. Loopback and
  `allowUnauthenticated` skip it.
- **The host's sign-in** (`createSignIn`, composed on `serve()`'s own request
  path and upgrade handler through `ServeOptions.signIn`) asks whether the
  caller holds the operator's password. Without its session cookie a page
  load goes to `/sign-in` and the API and a WebSocket upgrade get 401;
  `GET /healthz` and the sign-in routes answer without one. It names no
  principal: behind it, the flow's resolver still does, and must answer from
  a constant or from the operator the gate verified, never from the body, the
  query or a header (BP-031). The guard still runs behind it.

Which callers are held to what:

| Caller | Off loopback |
| --- | --- |
| An app on the kit (`createAppCli`'s `start`) | Needs `<APP>_PASSWORD_HASH` in the launch environment, which turns the host's sign-in on (on loopback too). With no hash, `start` exits 2 before anything listens, whatever the app's resolver. With one, the guard still refuses a flow on the default resolver (exit 2, naming it). No override. |
| `fsdev serve`, `fsdev dev`, `serve()` directly | The guard alone; `--allow-unauthenticated` / `allowUnauthenticated` skips it. A constant resolver binds a network until FIX-3043 settles how a resolver that checks a credential is told apart. |

A kit app's four variables are `<APP>_PASSWORD_HASH`, `<APP>_SECURE_COOKIE`,
`<APP>_ALLOW_HTTP` and `<APP>_TRUST_PROXY`, `<APP>` the app name upper-cased
with `-` as `_`. They are read only from the launch environment
(`launchEnv()`), never a folder `.env`, so nothing that writes the folder can
turn the sign-in off or change its password. Off loopback, plain HTTP is
refused unless `_SECURE_COOKIE=1` (TLS ends in front) or `_ALLOW_HTTP=1`.
A loopback bind answers only a loopback `Host` (against DNS rebinding);
`_TRUST_PROXY=1`, the operator saying a proxy on this machine forwards every
request, lifts that check behind the sign-in only, since such a proxy keeps the
public `Host`. Without it, `start` says so in its start-up lines; the 403
itself names nothing.
`<app> hash-password` makes the hash from a password on stdin. The session
cookie is named per app folder, and its signing key is made once by the
restart parent and handed to each child over IPC, never the environment or a
file, so an exit-75 restart signs no one out.

---

## Edge cases

- **`body.userId` is not the principal.** Action identity comes from the
  resolver. On `create_session`, `body.userId` is used only when no
  principal exists (default-resolver apps). A resolver that reads
  `body.userId` is a BP-031 violation.
- **No `userId` resolved.** With `requireUser: true` (the default) the
  host rejects with **401**. With `requireUser: false` and no
  `defaultUserId`, it rejects with **500** — the flow is misconfigured,
  not the caller.
- **`resolvePrincipal` returns `{ orgId }` with no `userId`.** Treated as
  no `userId`; falls through to `defaultUserId` and then to the rule
  above.
- **Session-user mismatch.** If a request names an existing session
  whose stored `userId` does not match the resolved principal, the
  engine rejects the request (`UserBindingMismatchError`). The check
  runs after resolution, at admission, before the request is
  acknowledged, and again on every path that loads a session. Over HTTP
  it is `404 Unknown session`, the answer an unused id gets. On a
  session-addressed management route the route-auth guard answers
  another user's session the same way, and every request-addressed
  route answers another user's request as an unused id (a 404, or an
  empty 200 on a request stream resumed from a cursor). Creating a
  session under an id already in use is the exception: 409, whoever
  holds it
  ([State and Scopes](./state-and-scopes.md#a-session-id-is-an-address-not-an-ownership)).

---

## Cross-references

- [Authentication (user guide)](../../apps/docs/docs/server/authentication.md) —
  wiring patterns, convenience helpers, and host-level fallback examples.
- [MCP Transport](./mcp-server.md) — MCP session identity and the
  `FlowMcpServerOptions.auth` slot.
- [Webhook Transport](./webhook-transport.md) — signature verification as
  the resolver.
- [Scheduled Actions](./scheduled-actions.md) — server-side resource as
  the principal source; the reference BP-031 implementation.
- [Voice Transport](./voice.md) — WebRTC / websocket identity.
- [Server Routes](./server-and-client.md) — the HTTP surface
  `resolvePrincipal` guards.
- [BP-031](../contributing/best-practices.md#bp-031-never-make-authorization-or-control-flow-decisions-from-caller-controllable-input)
  — never make auth decisions from caller-controllable input.
