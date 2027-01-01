---
"@flow-state-dev/react": patch
"@flow-state-dev/ui": patch
"@flow-state-dev/workstation": patch
---

A run of MCP tool calls reads as one short line in a conversation (FIX-3558). The line names the server, *Used Linear 4 times*, not each tool's wire name, so calls to different tools of one server count together. When two turns work at once in one conversation, each keeps one line of steps instead of starting a new one every time they alternate.
