---
"@flow-state-dev/engine": patch
---

A view no longer fails with `read_only` ("A view can't write to the user store") when it runs while a new user's or organization's first action is still storing their record (FIX-3467).
