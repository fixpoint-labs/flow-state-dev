---
"@flow-state-dev/core": minor
---

`sessionTitleGenerator` takes `once: true`, for a session whose user can name it too (FIX-3168). It titles an untitled session with its topic, such as "Trip Planning", and then leaves it alone: a session with a title costs no call, a name the user gives while one is being written stands, and messages that don't say what the session is about, such as a greeting, leave it untitled for the next turn. Without it, every run may improve the title, as before.

Docs: utility blocks reference (`sessionTitleGenerator`'s `once`).
