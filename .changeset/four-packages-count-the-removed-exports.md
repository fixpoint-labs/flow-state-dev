---
"@flow-state-dev/fsdev": patch
"@flow-state-dev/memory": patch
"@flow-state-dev/tools": patch
"@flow-state-dev/vercel": patch
---

If you are upgrading from an early November 2026 release: 1,550 exports have been removed from the roots of the published `@flow-state-dev/*` packages since then, so importing one from a package root no longer compiles; some of them were renamed or are exported from another entry (FIX-3498). Of those, 38 are from `fsdev`, 21 from `memory`, and one each from `tools` and `vercel`. Nothing more is removed from these four in this release; the entries below cover the removals.
