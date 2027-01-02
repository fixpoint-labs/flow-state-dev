---
"@flow-state-dev/claude-code": patch
---

`claudeCodeAgent` and `claudeCodeHarness` take `readTools` (FIX-3549): tools the host vouches change nothing outside the run, served to a `read-only` run, which otherwise has no shell and no network. The host is the judge of "reads only". A run at any other level is handed `mcpTools` alone, as before.
