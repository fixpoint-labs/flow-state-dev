---
"@flow-state-dev/react": patch
"@flow-state-dev/workstation": patch
---

Opening a coding task whose run used a sub-agent no longer makes its dialog flicker, or redraws the whole of Workstation (FIX-3475). A `container` item that names no `component` now draws nothing. Before, with renderers registered for named containers, drawing one threw. With none registered, it showed as JSON.
