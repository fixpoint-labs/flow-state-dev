---
"@flow-state-dev/core": patch
---

A model id that names a version only OpenRouter has, such as `google/gemma-4-31b-it:free`, is now asked of OpenRouter alone when an app sets `routeOrder` (FIX-3559). Before, a maker's key was asked first, and a refused call went on to the other accounts, which don't have that model. With no OpenRouter account in the order, no call is made.
