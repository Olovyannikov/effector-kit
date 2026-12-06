# Tickets order on `@effector-tools/models`

A booking with adults and children that have different documents.

What it shows:

- `union(...)` — adults and children as one collection addressed by
  `{ kind, id }`
- `ref(...)` — the booking keeps references; a deleted passenger disappears
  from it by itself
- `useCollection` — a card resolves its reference, `kind` narrows the type
- derived data (`$total`) as an ordinary `combine`

```bash
pnpm --filter @examples/booking dev
pnpm --filter @examples/booking test
```
