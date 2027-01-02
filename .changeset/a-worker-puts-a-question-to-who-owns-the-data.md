---
"@flow-state-dev/core": patch
"@flow-state-dev/tools": patch
"@flow-state-dev/workforce": patch
---

A worker that needs what a teammate holds, such as an issue in Linear, puts a question to that teammate. Before, a worker with no `delegates:` tried to file a task, was refused, and told the user the teammate wasn't available. Its prompt, the `askSession` tool and the refusal of such a task now all say to use `askSession`. A worker whose teammates all take its tasks is told nothing new, and still files lookups as tasks.

A worker answering a question, or told something with `tell` on the board it shares with the sender, can no longer change anything in a connected service. That turn is given only the connector's tools that read, even when the user lets a changing tool run without asking. A change has to be filed as a task. Which tools read is what the service itself says (`readOnlyHint`), so this is as good as the service's own marks; a tool the user turned off or wants to approve stays that way. Tools a plugin gives its worker without `defineConnector` aren't held to this. FIX-3589
