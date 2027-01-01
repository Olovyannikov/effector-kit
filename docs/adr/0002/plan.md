# Implementing one model interface

[Decision](../0002-one-model-interface.md) · [API audit](./audit.md) · [Target examples](./examples.md)

Start with Todo. It exercises initialization, commands, selections, relations and UI without requiring a second implementation of a process. The stages below are ordered so each change can be checked against a working consumer. Keep the previous release available while migrating consumers.

## Current implementation

Stage 1 is ready for review. The [Todo comparison](../../../packages/effector-models/__tests__/model/todo-variants.test.ts) runs both object forms alongside the existing functional and collection forms. The [object tests](../../../packages/effector-models/__tests__/model/object.test.ts) also cover the object side of stage 2, including same-tick writes, generated ids, reset and snapshot restore. The [type tests](../../../packages/effector-models/__tests__/model/object.types.ts) check command isolation and collisions. Run `pnpm bench:memory` to compare 1,000 unbound instances.

Stage 2 adds local reset handling, generated ids, bound lifecycle commands and ordered stores to functional models. The [functional lifecycle tests](../../../packages/effector-models/__tests__/model/runtime-lifecycle.test.ts) exercise batch failure, saved ids, nested counters, selection and concurrent calls. Older functional snapshots without a counter start from zero and skip occupied ids.

Stage 3 starts with [Todo](../../../apps/todo/README.md). It uses object models, selections and `child` with `field`. The React path for object models is in place, including the draft and child list render tests. [Tree Todo](../../../apps/tree-todo/README.md) now uses recursive `normalize`, a `computed` store and optional root sorting. The [tree tests](../../../apps/tree-todo/src/model/model.test.ts) cover cascading deletion and stable results for unaffected branches. [Food](../../../apps/food/README.md) uses object models for the menu and functional models for orders. Its [reload tests](../../../apps/food/src/model/model.test.ts) cover composite ids, unchanged references, price updates and removal of discontinued dishes before submission. [Booking](../../../apps/booking/README.md) now uses `union`, `ref` and React `useModel` with object models. Its [tests](../../../apps/booking/src/model/model.test.ts) cover equal ids across kinds and overlapping batches. The existing `collection` API stays available to current consumers.

Stage 4 covers `useModel` in React, Solid and Vue. The adapter tests exercise object extensions, union references, functional lifecycle commands and reactive selection. The [packed package check](../../../scripts/release/smoke.mjs) also exercises providers in ESM and CommonJS. Forms now owns its [state transitions](../../../packages/effector-forms/lib/model/storage.ts) and selects fields through the framework bindings. The [standalone package check](../../../scripts/release/forms.mjs) exercises field isolation, reset during validation, concurrent submission and list hydration before installing Models.

Stage 5 switches the public entry points to the unified API. [Cutover tests](../../../packages/effector-models/__tests__/cutover.test.ts) cover export names and snapshots across the version boundary. The release check compiles the target examples against the packed declarations. The previous adapters live only in test fixtures for historical regressions. Versions remain unchanged until release.

## 1. Prove the object overload and extension rules

- In `packages/effector-models/lib`, dispatch on a function versus a plain object. Keep functional type inference and the runtime in `runtime/`. Reuse the collection writer in `model.ts` for objects. Give an unnamed model in-memory storage without requiring a generated public name.
- Implement `model(initial, reducers, options?)` and `model(initial).api(reducers)` with the same command registration. A derived interface shares storage, id allocation, persistence and notifications. Its binding exposes exactly the commands of that interface.
- Test base, sibling and chained extensions in two forks. Check that updates are shared within a fork, deleting through one interface affects all, and base types never gain sibling commands. Reject conflicts at type level and runtime. Include data fields named `state` and `reducers`. Verify that functional models retain their existing inference and lack the extension method.
- Check memory and graph growth with 1,000 plain instances. Compare with the current collection and a functional model. Bindings should allocate on demand.

## 2. Make lifecycle and persistence explicit

- Test the [write matrix](./audit.md#write-semantics) first. Reuse the existing write path for relation maintenance, same-tick updates, order and reference stability. Preserve `set` semantics when ids repeat or disappear. Cover the [collision and snapshot rules](./audit.md#migration-decisions) before changing those paths.
- Extend functional `runtime/types.ts`, `facade.ts`, `model.ts` and local context creation together. Preserve initialization before publication, rollback on failure, cancellation, nested lifetimes and activation of saved instances. A failed batch must not publish partial creation facts.
- Check generated ids with empty batches, array payloads, explicit ids, concurrent calls, saved ids, deletion and hydration. Test optional versus required payloads. Verify every created id is reported once, including multiple writes in a tick.
- Cover object and functional resets, a null selection, dynamic id changes, and bindings held across delete and recreate. Test that a bound call on a missing selection cannot affect every instance. Verify silent restore and seeding independently from functional SSR activation.

## 3. Migrate data operations using the example apps

| Consumer | Change | Evidence required |
| --- | --- | --- |
| Todo | Migrate `seed`, `add`, `lens`, events and child selection. | Seed emits no lifecycle events. Toggling all and clearing completed tasks in one tick uses current state. Only the affected subtasks disappear. |
| Tree Todo | Keep recursive normalization and `computed`. Use `filter`, `sortBy` and selection writes. | Deleting a branch cascades. A leaf edit updates ancestor counts and preserves unaffected results. |
| Food | Switch `key` to `field`, keep composite dish ids and explicit mapping for the server DTO. | Reload keeps the order and unchanged dish references. Removed dishes disappear from order lines. |
| Booking | Update `union`, `ref`, generated ids and the UI discriminant. | A passenger removal clears only its matching reference. Two kinds can have the same id. Concurrent additions return their own ids in input order. |

## 4. Replace adapter dependencies before removing hooks

- Adapt React, Solid and Vue to both model forms and unions through `useModel`. Preserve the existing scope, null and reactivity contracts. Test id changes and extensions in each adapter. In React, verify a local input draft stays with its id across reordering.
- Stabilize the arrays produced by `child` and `ref` or retain equivalent selector comparisons. Plain `useStoreMap` on today's child index rerenders on unrelated writes. Measure an edit to a child's value, a sibling parent's insertion, then an insertion under the observed parent. Only the last should rerender the id list.
- Audit Forms separately. [Form logic](../../../packages/effector-forms/lib/model/form.ts) relies on first-write creation and per-action changes, including multiple submissions in one tick. In 0.4.2 the public type exposed a collection and all three adapters imported `useInstance`. Keep first-write creation and per-action changes private to Forms and use narrow selectors. Verify field isolation, reset during validation, concurrent submit, hydration and list identities against the packaged builds.

## 5. Cut over and verify

- Turn the target examples into compiled fixtures against the real exports. Include negative type tests. Exercise old and new saved data according to the agreed migration policy. Check mixed client and server versions, the legacy entry and the Forms peer range.
- Migrate remaining imports in packages, apps, examples and skills. Update both guide languages, README files, the API reference, the example checker and the generated agent documentation inputs. Explain changed duplicate creation, per-id events, alias removal, option positions and snapshot compatibility.
- Remove superseded exports only after the consumer checks pass. Inspect the built root and adapter exports and shipped types. Preserve the existing spawn error class. If the migration needs staging, keep the old release usable until the documented cutover.
- Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm docs:build` and `pnpm release:smoke`. Exercise the repository's Effector compatibility matrix. Verify that every supported adapter works from a packed package.

The first reviewable change ends after stage 1. It can demonstrate shared data and command isolation without removing the current collection API or requiring a release.
