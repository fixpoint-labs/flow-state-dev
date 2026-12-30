---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/workforce": minor
---

An app can say which models it runs, and which account to try first for one of them (FIX-3430). `createFlowState`'s `models` and `createModelResolver` take `allow`, a list of `maker/model` names: a call for any other model is refused by name before it is made, whoever asks, backup models and `openrouter:…` names included. `allow` can also be a function, asked at each call, for a list that changes while the app runs. `routeFirst` gives a model its own first account, then the rest of `routeOrder`. Set neither and nothing changes.

`MODEL_LIST` is the list of current models the framework ships, for `allow` or a picker, and `modelKey` compares two spellings of a model's name.

Workforce's `hire` checks take the app's `routeFirst`, and match a model in either spelling. A `retiredSettings` entry can be `{ name, drops }`, to retire only some of a setting's values.

Docs: models guide (`allow`, `routeFirst`, `MODEL_LIST`); `createFlowState` reference (`models.allow`, `models.routeFirst`); workforce kit reference (`retiredSettings` entries).
