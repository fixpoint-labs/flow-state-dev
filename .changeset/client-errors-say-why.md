---
"@flow-state-dev/client": patch
"@flow-state-dev/react": patch
"@flow-state-dev/orchestration": patch
"@flow-state-dev/devtool": patch
---

A failed call says what the server said (FIX-3400).

`ClientHttpError.message` is now the server's own words: the answer's `message`, else its `error`. It says "Request failed (409)" only when the answer has neither. Screens that show a failed read used to show the bare code, such as `not_readable`, even when the server also sent a sentence. `status` and `body` are unchanged, so code that branches on them keeps working; code that matches on the old message text should read `status` instead. A refused stream's `body` is now parsed JSON, like every other call's.
