---
"@flow-state-dev/app": minor
---

A UI slot's value can carry fields of the app's own beside `entry` and `title`: declare the slot with `slot.keyed(uiSlotValueWith({ order: z.number().optional() }))` (from `@flow-state-dev/app/kit`), and the fills view lists each fill's fields as `fields`, which `useUiSlot` hands the page. A field is a string, number or boolean. `<UiFill fill={…} where="kit.slot" props={…} />` (from `@flow-state-dev/app/react`) draws one fill from `useUiSlot` in its own error boundary, for a page that lays a slot's fills out itself (FIX-3179).
