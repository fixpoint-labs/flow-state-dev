---
"@flow-state-dev/workforce": patch
"@flow-state-dev/harness-manager": patch
---

The worker flows, the roster flow and the error reporter attach their lifecycle work as hooks (FIX-3133): a worker flow loads its worker in `request.hooks.requestStarted`, the error reporter releases its claim from the report entry's `hooks.actionErrored`, and the harness manager's review step discards its screenshots from `blockCompleted` / `blockErrored` fills. Behaviour is unchanged, except that a failed claim release or screenshot discard is now reported on the request's logger. The message for a turn that loaded no worker names `request.hooks.requestStarted`.

Docs: none beyond the hooks pages in the core changeset.
