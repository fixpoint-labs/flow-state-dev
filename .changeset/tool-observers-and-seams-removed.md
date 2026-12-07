---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
---

Tool observers and the engine's internal execution seams are removed (FIX-3133).

- **`tools.onToolStarted`, `tools.onToolCompleted` and `tools.onToolErrored` are gone.** A flow definition, a flow copy's options, or a generator's `flowTools` that sets one is refused when it is built, naming the field. There is no alias. Run that work in the tool block itself, or declare a point on the tool block and fill it through that block's own `hooks`. `tools.defaults` (timeout and retry) is unchanged.
- **`HookHandler` and `ToolLifecycleEvent` are no longer exported from `@flow-state-dev/core`.**
- **`executeBlock` no longer takes `internalSeams`**, and refuses the option by name. The seams (input, output and error interceptors, generator and action lifecycle signals) were never set outside engine tests.

Docs: the tools, flows, generators, blocks and errors reference pages drop the tool observers; the *Hooks* pages carry the replacement.
