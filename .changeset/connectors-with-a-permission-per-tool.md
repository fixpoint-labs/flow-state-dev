---
"@flow-state-dev/tools": minor
"@flow-state-dev/workstation": minor
---

A plugin can bring an outside service into the app as a connector, and you choose what teammates may do with each of its tools (FIX-3509). `defineConnector`, from the new `@flow-state-dev/tools/connectors`, turns a service's MCP server into tools for the worker that picks them. A tool that only reads runs by itself, and any other asks you first, showing everything it will send. The plugin's page under Plugins lists the tools, and sets each to *Use without asking*, *Ask me first* or *Off*, from the next call, with no restart.

A task that waits on an approval can now be answered from its card and its sheet, with Approve or Don't. Before, both said Workstation couldn't answer this kind of wait yet.

`getCatalog()` in `@flow-state-dev/tools/mcp` also gives each tool's `title` and whether the server says it only reads (`readOnly`).
