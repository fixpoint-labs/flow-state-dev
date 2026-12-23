---
"@flow-state-dev/engine": minor
---

The durability sweeper reads a wait's deadline in one place, its wake (FIX-3400). A request that parked on a wait before engine 0.3.0, which kept the deadline as the suspension's expiry, and is still parked is not resumed with `wait_timed_out`: its suspension is marked `expired` and the request stays `suspended` until it is stopped. Every later wait resumes at its deadline as before.
