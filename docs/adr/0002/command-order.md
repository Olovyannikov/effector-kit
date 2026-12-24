# Object model command ordering

[Model interface](../0002-one-model-interface.md) · [API audit](./audit.md) · [Current guide](../../guide/collections.md#command-order)

**Accepted**

## Decision

Guarantee the order and results of commands delivered to object models within a scope. Let Effector schedule independent observers. Sharing a clock with a command does not mean the command has completed.

## Guarantees for callers

- **Delivery.** Process each payload that reaches a command once, in arrival order within its scope. A launch in a different scope cannot reorder those deliveries. Effector can batch upstream samples. Paths through `.prepend` and nested samples can reach the model in different orders.
- **Writes.** A reducer reads the previous committed state. Two toggles of one instance cancel each other. A selection evaluates membership when its command runs. A silent `restore` still affects the next command.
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

Before writing, capture the selection for dynamic deletion readers on affected models and their declared children. Visit each model once per command, even through cyclic relations. This bounds the work to the reachable graph. Broadcasting to every binding would initialize unrelated stores in a fresh fork.

This relies on [Effector computation priority](https://effector.dev/en/explanation/computation-priority/) and graph internals in [graph.ts](../../../packages/effector-models/lib/runtime/graph.ts). The public API and snapshot format stay unchanged.

## Verification

[Command scope tests](../../../packages/effector-models/__tests__/command-scope.test.ts) cover overlapping launches, binding disposal, selectors declared in different orders and cascades. [Write order tests](../../../packages/effector-models/__tests__/write-order.test.ts) check repeated and nested deliveries, recovery after a reducer error and dependent reads on `created`. For parallel observers, compare graphs with and without a binding and assert the final state separately.
