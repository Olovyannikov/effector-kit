# Tickets order

A booking with passengers of two kinds: adults with a passport and children
with a birth certificate.

What it shows:

- `union(...)` — two different models are handled as one collection
- `ref(...)` — the booking tracks passengers without owning them
- `lens.match(...)` — one action ("clear documents") goes to a different
  field of every variant
- `lens.ids(id).single()` + `useModel(model, lens)` — one instance created on
  an explicit `appStarted` event

```bash
pnpm --filter @effector-kit/tickets-order-app dev
pnpm --filter @effector-kit/tickets-order-app test
```
