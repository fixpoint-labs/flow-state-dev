---
"@flow-state-dev/app": patch
"@flow-state-dev/engine": patch
---

An app started through `createAppCli` draws its kits' UI slot fills: the folder its `start` hook receives has `uiFills(kits, { root, fill })`, which builds the fills of the kits the app installs into `.flow-state/data/<app>/ui-fills/` and returns `{ kit, adapter }` to pass to `createFlowState` (`kits: [...kits, fills.kit], adapters: [fills.adapter]`). The hook names the kits, since the app's settings choose them.

A fill's file now reaches a configured resolver with no claimed user: `?userId=` on its address is read only by the framework's development resolver, as the view's `userId` is (FIX-3189).

Engine: `InboundTransportHost` (`@flow-state-dev/engine/host`) has an optional `resolvers.principal`, the host-level principal resolver, which `createInboundTransportHost` fills in. If you build an `InboundTransportHost` by hand, set it: without it, the app kit's fills route refuses every caller.
