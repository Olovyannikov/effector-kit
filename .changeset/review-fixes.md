---
'@effector-kit/models': minor
'@effector-kit/react': minor
---

Fixes found during a review of the runtime and the React bindings.

`@effector-kit/models`

- child collections stay isolated per parent on `delete` and `addAlias`
- `$instances` gets a new reference when a store of an instance changes, so
  derived stores recompute
- children selected through a parent lens are matched by their own ids
- a `ref` forgets deleted instances
- union refs can be returned from `model.fn`
- `id` is reserved for the instance id
- targeting an empty lens selection is a no-op instead of a rejected effect
- `target()` / `clock()` of a lens are cached
- the `effector` peer range is limited to 23.x, the missing `./react` export
  is removed

`@effector-kit/react`

- `useModel` applies updates synchronously: controlled inputs keep the caret
- hooks with the same id share one instance; an instance the hook did not
  create is never reset or deleted
- a `Suspense` boundary hiding the subtree no longer destroys the instance
- the same hooks run in every mode, so a component can switch between them
- a lens no longer misses updates made between render and subscription
- handlers and entities keep their identity between renders
- automatic ids come from `useId`
- union refs resolve to entities with correct `onXxx` handlers
- `<Component model={entity} />` accepts the resolved entity of an owned
  created model
- `@effector-kit/models` is a peer dependency
