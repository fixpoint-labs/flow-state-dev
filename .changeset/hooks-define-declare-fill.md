---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
---

Hooks: define a point, declare it in any block, fill it from the block's config (FIX-3133).

- **`defineHook({ name, inputSchema })`** makes a point. Exported from `@flow-state-dev/core` and the new `@flow-state-dev/core/hooks` subpath.
- **A sequencer declares a point with `.hook(h, options?)`.** The step raises the point with the running value and passes the value on; each fill runs as a tap (its output is dropped).
- **A handler declares points with `declares: [h | { hook: h, ...options }]`** and raises one mid-execute with `await ctx.hook(h, value)`. Raising a point the handler does not declare throws.
- **Any block fills the points it declares with `hooks: { [name]: [block, ...] }`**, an ordered list. A fill for a point the block does not declare, and two different hooks with one name, are refused as the flow is built.
- **The declaration decides how a point runs, never a fill.** By default each fill is waited for in order and a failure fails the step, as `.tap()` does. `alongside: true` runs the fills as side-chain work that drains before the request ends. `rescue: "report"` logs a failed fill as one `warn` on the request's logger (naming the point and the fill) and runs the next; `rescue: [handlers]` uses `.rescue()`'s handlers.
- The raised value is checked against the hook's `inputSchema`.
- **`BlockContext` has a new required member, `hook`.** A block's context gets it from the runtime; a hand-written mock context typed as `BlockContext` needs one (for example `hook: async () => undefined`) to typecheck.

```ts
const reviewed = defineHook({ name: "reviewed", inputSchema: reviewSchema });
sequencer({ name: "review", hooks: { reviewed: [notify] } }).step(judge).hook(reviewed);
handler({ name: "settle", declares: [reviewed], execute: async (r, ctx) => { await ctx.hook(reviewed, r) } });
```

**The lifecycle points are hooks now, each taking an ordered list of blocks.** Every old field is refused by name, naming its replacement (no alias).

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

Docs: at release, packages/core/README.md is to name `defineHook`, `.hook()`, `declares`, `ctx.hook()`, the `hooks` config and the `@flow-state-dev/core/hooks` subpath (not edited in this PR; `/release-docs` writes it). The epic's story lands with the rest of FIX-3133 (a *Hooks* concept page after *Composition* and a reference page after *Flows*; the sequencer methods and blocks reference pages gain `.hook()`, `declares`, `ctx.hook()` and `hooks`).
