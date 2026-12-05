---
"@flow-state-dev/engine": patch
---

FIX-3103: a stored session, user or org state field whose value fails its schema is now abandoned when read. It reads as the field's static default, or as no value when the field has none, instead of reaching the flow as stored. Before 1.0 an old stored shape is not migrated or tolerated, and the next full-record write drops it. Only the failing value is replaced: inside a declared object, just the failing child, so its siblings and keys the flow does not declare are kept, and inside a declared array, just the failing elements, so a stored list is never read as unset, unless what is left breaks the array's own rules, when the whole list is replaced. A refined or strict object that fails is replaced whole. A field whose schema declares a default factory or a `z.lazy` is still read as stored.
