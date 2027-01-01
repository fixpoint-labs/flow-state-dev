---
"@flow-state-dev/tools": patch
---

The built-in `fetch` provider now reads JSON and plain-text responses (FIX-3514). A JSON answer, such as a package's entry on the npm registry, or any `text/*` response other than HTML comes back in `markdown` exactly as the server sent it, with an empty `title`. Before, a body with no HTML in it failed with an unclassified error. The request's `Accept` header now names JSON and other text after HTML. HTML pages read as before.
