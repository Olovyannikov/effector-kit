# Food order on `@olovyannikov/effector-models`

The same ordering flow as [`food-order`](../food-order), built on the keyed
models package.

What it shows:

- one order per restaurant: `upsert` keeps an existing order when the
  restaurant is opened again
- `child(...)` — order lines are deleted together with the placed order
- `useChildIds` + `useInstance` — changing an amount rerenders one line
- regular effector units (`$route`, `submitOrderFx`) next to models

```bash
pnpm --filter @effector-kit/food-next-app dev
pnpm --filter @effector-kit/food-next-app test
```
