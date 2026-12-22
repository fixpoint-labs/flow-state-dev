---
"@flow-state-dev/workforce": patch
---

A push to a followed pull request is reported when it lands before the next poll after a review or another event (FIX-3359). That head used to be missed, so it was never reviewed. For your own `SubscriptionProvider`: an `etags` key that starts with `#` is your own mark, and is now passed to `poll` while a delivery is owed too. Every other key is still held back then.
