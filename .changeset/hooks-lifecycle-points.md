---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
---

**The lifecycle points are hooks now, each taking an ordered list of blocks (FIX-3133).** Every old field is refused by name, naming its replacement (no alias).

- **`request: { hooks: { requestStarted: [...], requestFinished: [...] } }`** replaces `request.onStarted` / `request.onFinished`. A `requestStarted` fill that throws fails the request, as before.
- **An entry's `hooks: { actionErrored: [...] }`** replaces the entry's `onErrored`. It runs on actions, internal and task entries, webhook bindings and static schedules alike.
- **A block's `hooks: { blockCompleted: [...], blockErrored: [...] }`** replaces the `onCompleted` / `onErrored` callbacks: fills are blocks, not functions. Every block has the two points without declaring them. `blockCompleted` gets the output (a fill that throws fails the block); `blockErrored` gets the error and never runs for a suspension. A generator's `onCompleted` `meta` argument goes with it, and `GeneratorCompletedMeta` leaves core's exports.
- **There are no completion points.** `request.onCompleted`, `request.onErrored` and an entry's `onCompleted` are refused by name, pointing at `request.hooks.requestFinished` (it runs with `status: "completed"` or `"failed"` and the error) or the entry's `hooks.actionErrored`.
- **Once the action's block has returned, no fill fails the request.** A `requestFinished` or `actionErrored` fill that throws, or a `blockErrored` one, writes one `warn` on the request's logger (naming the point and the fill), and the next fill still runs. Before, a completion hook's throw failed a request whose work was done, and an error-path hook's throw was swallowed with nothing said. A flow that must fail a finished request does it with a request-end verdict.
- **Completion-time model identity is retired.** A generator's `onCompleted` third argument (`meta.model`) has no replacement on `blockCompleted`; nothing in the repo read it.
- **A generator's statically installed capability tools are walked** like its own `tools` array, so their fills resolve and their dispatchers are checked when the flow is built.
- **A `.connectOutput()` copy runs its `blockCompleted` fills on the authored output**, before the mapper.
- A request point's fill runs on its own path beside the action's block: `observer[requestStarted]`, then `observer[requestStarted.1]` for the second.

```ts
defineFlow({
  request: { hooks: { requestFinished: [bash.cleanupBlock, flushLogs] } },
  actions: { report: { block: report, hooks: { actionErrored: [releaseClaim] } } },
});
handler({ name: "review", hooks: { blockErrored: [discardScreenshots] }, execute });
```

Docs: at release, the Hooks concept and reference pages and the blocks and flows reference pages are to name `request.hooks`, an entry's `hooks.actionErrored`, and a block's `hooks.blockCompleted` / `hooks.blockErrored`, and drop the old lifecycle fields (`/release-docs` writes them).
