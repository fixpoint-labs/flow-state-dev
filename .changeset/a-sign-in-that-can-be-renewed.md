---
"@flow-state-dev/tools": patch
---

A connector's browser sign-in now lasts with services that give a refresh token only to an app that asks for `offline_access`, such as Vercel. Before, such a sign-in ended with its first token, often after an hour, and the user had to sign in again. It is asked for only where the service says it offers it. (FIX-3585)
