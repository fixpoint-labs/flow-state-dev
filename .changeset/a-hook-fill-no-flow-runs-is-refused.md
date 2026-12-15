---
"@flow-state-dev/engine": patch
---

A hook fill no flow runs stops the app at start (FIX-3185). A fill an app gives a kit's hooks slot in `fill`, or a kit gives it in `contributes`, used to be accepted when no flow that kit installs declares its point, and then never ran. Now `ready()` rejects with one `FlowStateConfigError` that names every such fill: the point, the slot, who filled it (`the app`, or the kit), the fill's block, and the points the kit's flows do declare. A fill that runs in one of the kit's flows and not another is fine. The check runs once every kit has installed, so an install that throws is still the error you see. A fill from a plugin's `hooks/` file is unchanged: an install-report line, refused only when its plugin requires the file.

Docs: the kits reference page in apps/docs (the `hooks` slot) gains that a fill no flow of the kit runs is refused at start, and when, beside the existing refusal of a point the slot doesn't take.
