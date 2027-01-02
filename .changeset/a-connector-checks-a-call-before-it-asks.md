---
"@flow-state-dev/tools": patch
"@flow-state-dev/workstation": patch
---

A connector checks a call against the tool's input schema before it asks you to approve it (FIX-3563). A call the service would refuse goes back to the teammate to correct, and you are asked only about one that fits. An approval you answered now shows its first line as formatted text, and names a connector's tool in words, such as *Linear: Update issue*.
