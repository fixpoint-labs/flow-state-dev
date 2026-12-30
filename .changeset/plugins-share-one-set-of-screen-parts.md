---
"@flow-state-dev/workstation": minor
---

Plugins no longer each carry a copy of the same buttons, notes and reads (FIX-3467). Workstation's page supplies `@flow-state-dev/workstation/plugin-ui` to every plugin's screen: the parts it draws with (`Screen`, `Button`, `Icon`, `Welcome`, `Loading`, `Problem`, `SampleNote`, `FullWindow`, `Announce`), its live reads and actions (`useLive`, `useRun`, `useTeam`, `messageTeammate`), and the types of what each slot hands a screen. A fix to one of them reaches every installed plugin without packing it again. A plugin that imports it needs this version of Workstation or later; on an older one its screens show an error in their place, and the rest of the app works. Plugin Builder writes new plugins with it.

Docs: the plugins page's part on UI fills lists the library, its parts and the `wsp-` class rule.
