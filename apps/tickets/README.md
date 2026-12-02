# Tickets order on `@olovyannikov/effector-models`

A booking with adults and children that have different documents.

What it shows:

- `union(...)` — adults and children as one collection addressed by
  `{ kind, id }`
- `ref(...)` — the booking keeps references; a deleted passenger disappears
  from it by itself
- `useModel` — a card resolves its reference, `kind` narrows the type
- derived data (`$total`) as an ordinary `combine`

```bash
pnpm --filter @examples/tickets dev
pnpm --filter @examples/tickets test
```
