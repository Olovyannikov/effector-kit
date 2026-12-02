# Food order on `@olovyannikov/effector-models`

Pick a restaurant, collect an order, place it.

What it shows:

- one order per restaurant: `upsert` keeps an existing order when the
  restaurant is opened again
- `child(...)` — order lines are deleted together with the placed order
- `useChildIds` + `useModel` — changing an amount rerenders one line
- regular effector units (`$route`, `submitOrderFx`) next to models

```bash
pnpm --filter @examples/food dev
pnpm --filter @examples/food test
```
