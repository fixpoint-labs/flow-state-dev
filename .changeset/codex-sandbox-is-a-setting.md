---
"@flow-state-dev/workstation": minor
---

Codex coding runs are no longer sandboxed by default: they reach what your account can, as Claude Code runs do, so they commit their own work and reach services such as Linear. Set `workstation.codexSandbox` to `true` in the folder's `.flow-state/settings.json` (or `WORKSTATION_CODEX_SANDBOX=true`, or *Sandbox Codex* under Settings → Coding) to have them write only their checkout, its git directories and temp folders, with the network open. Turning it on applies at the next restart; turning it off in a folder also needs `flow-state init` to confirm it (FIX-3443). Docs: `packages/workstation/README.md`.
