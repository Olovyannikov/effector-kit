# Tickets order on `@olovyannikov/effector-models`

The same booking as [`tickets-order`](../tickets-order), built on the keyed
models package.

What it shows:

- `union(...)` — adults and children as one collection addressed by
  `{ kind, id }`
- `ref(...)` — the booking keeps references; a deleted passenger disappears
  from it by itself
- `useUnionInstance` — a card resolves its reference, `kind` narrows the type
- derived data (`$total`) as an ordinary `combine`

```bash
pnpm --filter @effector-kit/tickets-next-app dev
pnpm --filter @effector-kit/tickets-next-app test
```
