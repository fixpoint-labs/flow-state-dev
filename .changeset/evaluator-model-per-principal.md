---
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
"@flow-state-dev/app": patch
---

An evaluator whose `model` is a string now runs on an app host that serves more than one principal (`createAppCli({ principals: "multi" })`), resolving the string with the calling principal's keys, as a generator's model call does (FIX-3204). Before, it refused with "the app's model resolver has no resolveEvaluationModel hook".

- **`ModelResolver.resolveEvaluationModel` takes a third, optional argument**, the same `ResolveModelCallOptions` a generator's call gets. The engine passes the run's verified principal in it. A custom resolver that ignores it is unchanged; one that wraps another resolver should forward it, as `forceModelResolver` (`fsdev --model`) now does.

Docs: the model-resolver reference's `resolveEvaluationModel` signature gains `options`; the multi-principal host section can say evaluators resolve per principal too.
