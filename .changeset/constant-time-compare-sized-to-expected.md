---
"@flow-state-dev/engine": patch
---

The constant-time compare behind secret and signature checks no longer reveals the expected value's length (FIX-3099). The bearer-secret resolver, the HMAC and webhook signature verifiers, and push-ticket verification compared the caller's value padded to the longer of the two inputs, so sending ever-longer values changed the work done. The compare now always runs over the expected value's length. Which values match is unchanged.
