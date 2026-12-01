---
"@flow-state-dev/devtool": patch
---

A block's detail panel in the DevTool trace now shows its input when the block runs inside a sequencer (FIX-3016). Such a step records its input as a ref to the step before it, and the panel used to show input only when it was recorded inline. The input resolves the ref and links to the step it came from. For an evaluator the Input section opens by default, above the questions and answers, since it is the value the questions were asked about.

Docs: none (a DevTool display fix; no API change)
