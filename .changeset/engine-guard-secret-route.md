---
"@flow-state-dev/engine": minor
---

`guardSecretRoute` is exported from `@flow-state-dev/engine/host`, for an adapter route that sets or clears a secret (FIX-3154). It refuses a request a browser marks cross-site (403), a caller the host's principal resolver refuses (with that refusal's own 4xx, where it used to surface as a server error), and a body that isn't `application/json` (415), each as `{ error, message }` JSON with the words the route gives. It returns the caller's principal, or the `Response` that refuses the request. The cross-site and body checks are each optional, for a read or a route with no body.

`@flow-state-dev/engine/host` also exports `createKeyedAsyncGate` (with its `KeyedAsyncGate` and `GateLease` types): a first-in, first-out lock per string key, for an adapter that must take writes to one file or record in turn (FIX-3154).
