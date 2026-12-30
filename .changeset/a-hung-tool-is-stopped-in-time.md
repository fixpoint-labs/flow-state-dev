---
"@flow-state-dev/core": minor
"@flow-state-dev/tools": minor
"@flow-state-dev/projects": patch
"@flow-state-dev/workspace": patch
---

A tool's `timeoutMs` now stops the tool, not only the wait for it (FIX-3432). At the limit the attempt's `ctx.signal` aborts and the call fails with `tool "<name>" timed out after <n>` (such as `30s`), where it said `tool:<name> timed out after <n>ms`. A retry starts only once the attempt before it was aborted, a late result is dropped, and a person's stop still reads as a stop and runs no retry. `withDeadline` is exported from core for a block that bounds its own work the same way.

MCP tool calls, and each server's connect and tool listing, give up after 60 seconds; a server that misses it is marked errored and the other servers' tools are kept. Set `timeoutMs` on `MCPServerConfig`, or on a project's `ProjectMcpServerConfig`, to change it, or `false` for none. `fetch` gives up after 30 seconds and `search` after 60, each with a `timeoutMs` option (`false` for none), and both pass the stop to the provider's request. `fetchValidated` accepts `timeoutMs: false`.

Docs: reference/tools.md, catalog/tools/fetch.md, catalog/tools/search.md, catalog/tools/mcp.md, reference/generators.md
