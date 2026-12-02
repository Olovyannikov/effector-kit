# Food order

Pick a restaurant, collect an order, place it.

What it shows:

- `useModel(model, { id, retain: true })` — one order per restaurant that
  survives navigation between screens
- `child(...)` — order lines live inside their order
- `useModel(model, lens)` — a list of all alive orders on the first screen
- regular effector units (`$route`, `submitOrderFx`) next to dynamic models:
  the order is deleted by a plain `sample` when the effect is done

```bash
pnpm --filter @effector-kit/food-order-app dev
pnpm --filter @effector-kit/food-order-app test
```
