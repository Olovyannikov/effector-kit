# One model interface for data and processes

We decided to use `model` for both plain data and processes in the next breaking release. An object describes the initial state of an instance in a shared collection. A function describes the local Effector units owned by each instance.

## Why

Food needs both forms. Thousands of dishes can share one store, while each order owns independent effects, pending state and cleanup. The caller should be able to select a dish and an order by id in the same way. The argument to `model` determines which operations are safe. In particular, a reducer cannot write the derived stores of a functional model.

Keep the public API small. Use Effector for orchestration, projections and list rendering. Add a model operation when it protects an invariant across instances or handles their lifetime. For example, a selection can delete matching instances at the moment of the write. A second mapping API would duplicate store operations.

## Considered options

- [ADR-0001](./0001-model-first.md) gives collections their own creation, addressing and UI conventions. We keep its storage decision and supersede those separate conventions when the new API ships.
- Giving every instance its own graph makes the expense of a process unavoidable for plain data. Inferring which graphs can be reduced to data would also require interpreting arbitrary user code.
- A plain dictionary with Effector `createApi` works for small lists. Each consumer then has to implement id routing, batch updates and relation maintenance.

## Consequences

The public interface can grow through `.api(reducers)` while storage and lifetime stay shared within each scope. An extension leaves its parent and siblings unchanged. Functional models compose through ordinary Effector units. The [command ordering decision](./0002/command-order.md) describes how object models handle multiple writes in one tick.

This is a design decision. Version 0.13 still exposes `collection` and `lens`. See the [API audit](./0002/audit.md), [target examples](./0002/examples.md) and [implementation plan](./0002/plan.md).
