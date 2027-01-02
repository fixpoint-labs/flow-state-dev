---
"@flow-state-dev/github": patch
---

`githubRequest` is exported (FIX-3549): one request to GitHub's API on a token, with GitHub's headers, a 20-second bound that covers the body, and the token redacted from any error. The provider's own reads now go through it, unchanged.
