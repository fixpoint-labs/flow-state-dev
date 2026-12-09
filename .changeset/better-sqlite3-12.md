---
"@flow-state-dev/store-sqlite": patch
"@flow-state-dev/shift-manager": patch
---

SQLite comes from `better-sqlite3` 12, which ships ready-built for Node 24 on macOS (Apple silicon and Intel), Linux and Windows, so installing no longer compiles it from source, a step that needs Python, a C++ toolchain and a download of Node's headers (FIX-3156).
