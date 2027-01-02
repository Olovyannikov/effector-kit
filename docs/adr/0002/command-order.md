# Object model command ordering

[Model interface](../0002-one-model-interface.md) · [API audit](./audit.md) · [Current guide](../../guide/collections.md#command-order)

**Accepted**

## Decision

Guarantee the order and results of commands delivered to object models within a scope. Let Effector schedule independent observers. Sharing a clock with a command does not mean the command has completed.

## Guarantees for callers

- **Delivery.** Process each payload that reaches a command once, in arrival order within its scope. A launch in a different scope cannot reorder those deliveries. Effector can batch upstream samples. Paths through `.prepend` and nested samples can reach the model in different orders.
- **Writes.** A reducer reads the previous committed state. Two toggles of one instance cancel each other. A selection evaluates membership when its command runs. A silent `restore` still affects the next command.
- **Lifecycle.** Publish `created`, `deleted` and `renamed` in write order. Within a replacement, report removals before creations. Finish the rows of a batch before reporting the next command. Resolve the id for a binding’s `instance.created` after the command, including updates to computed selectors. The event payload captures the write even if a later command has already changed the store.
- **Generated ids.** The default `addFx` handler queues the write when it runs, on the current stack. A command such as `clear` can reach the model after `addFx` is triggered but before its handler runs. The effect reports its own generated ids asynchronously after the write commits. For any command that depends on that write, use `addFx.doneData` or await the returned promise, even if the command ignores the ids.
- **Deletion.** Capture the selected id before the command's first write, including a parent write that can change the child's selector. One batch and its cascades use that id throughout. The binding reports its removal at most once. Two separate commands resolve the selection twice. The model still reports every removed instance through `instances.deleted`.
- **Observation.** A parallel sample can read earlier state. For successful creation or deletion, use the corresponding lifecycle event and its payload. A duplicate create emits no creation event. For an update that may be a no-op, express dependent changes together in one reducer. Store updates cannot acknowledge a no-op. Check final state after `allSettled` in tests.

For example, the following two reads answer different questions.

```ts
sample({ clock: addClicked, target: Tasks.instances.create })
sample({ clock: addClicked, source: Tasks.instances.$ids, target: idsAtClick })
sample({ clock: Tasks.instances.created, fn: ({ id }) => id, target: taskSelected })
```

Only the last link depends on successful creation. It receives the actual id even if another command changes the collection in the same tick.

## Why

[Food](../../../apps/food/src/model/orders.ts) uses the deleted dish's state to update the right order. [Booking](../../../apps/booking/src/model/booking.ts) associates generated passenger ids with a booking. Both consumers need the result of a specific command. Reading the collection on a parallel path cannot identify that result reliably.

A parent deletion can also change the selected child. Suppose the selected id follows the first list, and both lists and tasks have ids `a` and `b`. Deleting list `a` moves the selection to `b`. The cascade must still report the removal of task `a` to the binding. Filtering by the current id when the child is deleted loses that event.

## Implementation and trade-offs

Effector schedules each delivery on its own stack after samplers. A batched sampler shared between scopes could merge deliveries. Each scope keeps a queue only while draining the writes and cascades of one command. Advancing independently of the reducer lets later commands run if a reducer throws.

Before writing, capture the selection for deletion readers on affected models and their declared children. A union filters by kind before scheduling writes. Visit each model once per command, even through cyclic relations. This bounds the work to the reachable graph. Broadcasting to every binding would initialize unrelated stores in a fresh fork.

Queue lifecycle events alongside the writes that produced them. Index bindings by event and selected id once per command. When a creation has binding readers, a sampler at the end of the command lets computed selectors settle before indexing them. Each row has its own effect step so a downstream sample can read every payload. Deferring the allocation event on the same stack prevents a long chain of nested `addFx` handlers from overflowing the call stack.

This relies on [Effector computation priority](https://effector.dev/en/explanation/computation-priority/) and graph internals in [graph.ts](../../../packages/effector-models/lib/model/effector/graph.ts). The public API and snapshot format stay unchanged.

## Verification

[Command scope tests](../../../packages/effector-models/__tests__/model/command-scope.test.ts) cover overlapping launches, binding disposal, selectors declared in different orders and cascades. [Write order tests](../../../packages/effector-models/__tests__/model/write-order.test.ts) check repeated and nested deliveries, recovery after a reducer error and dependent reads on `created`. [Lifecycle tests](../../../packages/effector-models/__tests__/model/object-lifecycle.test.ts) cover dependent models, binding selection, cascades, overlapping scopes and long sequences of commands. [Routing tests](../../../packages/effector-models/__tests__/model/lifecycle-routing.test.ts) cover replacement, rename, allocation timing and bindings across scopes. For parallel observers, compare graphs with and without a binding and assert the final state separately.
