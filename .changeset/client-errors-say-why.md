---
"@flow-state-dev/client": minor
"@flow-state-dev/react": minor
"@flow-state-dev/orchestration": minor
"@flow-state-dev/devtool": patch
---

A failed call now says what the server said: `ClientHttpError.message`, and the `failure.message` of `useView` and `useResource`, hold the server's own words in place of "Request failed (409)" or a bare code (FIX-3400). **Breaking:** code that matches on the old text should read the error's `status` or the code in its `body.error`, or a hook's `failure.httpStatus`. A refused stream's `body` is now parsed JSON, like every other call's.
