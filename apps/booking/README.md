# Tickets order on `@effector-tools/models`

A booking with adults and children that have different documents.

- Adults and children use separate object models. `union` addresses a passenger by `{ kind, id }`, so an adult and a child can share an id.
- Each `instances.addFx` call returns the ids it generated. The booking restores the requested passenger order when combining the two batches.
- `ref` keeps the booking's passenger list in sync. Removing a passenger drops only the matching reference. Removing the booking leaves its passengers alive.
- Each card calls `useModel(Passengers, passenger)`. The `view.kind` check narrows both the document fields and their editing commands.
- The total and each card share one pricing rule. Children under two travel for free.

```bash
pnpm --filter @examples/booking dev
pnpm --filter @examples/booking test
```
