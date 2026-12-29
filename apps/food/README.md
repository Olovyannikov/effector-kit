# Food order on `@effector-tools/models`

Restaurants and dishes use object models. Orders, placements and payments use functional models. The example builds on the
[food-order](https://github.com/effector/model/tree/main/apps/food-order)
reference application.

- [restaurants.ts](./src/model/restaurants.ts) uses `normalize` to load a nested menu. Each dish id combines the restaurant and dish names. The `child` relation fills the `restaurant` field.
- On reload, Food reuses equal category and additive arrays so `menu.set` can preserve unchanged rows. A price change updates the total. `Dishes.instances.deleted` removes discontinued dishes from the order before submission.
- `useList` renders ids in menu order. Each card subscribes to its own data with `useModel`. The current dish and order use the same `instances.at(id).instance.$state` binding.
- Each restaurant has an order with its own lines and total. Changes are
  locked while the restaurant processes the order. [orders.ts](./src/model/orders.ts)
  uses `Orders.instances.at($restaurantName)` to read and submit the selected order.
- [placement.ts](./src/model/placement.ts) uses `spawn(Placements.placeFx)` and
  `spawn(Payments.payFx)`. Local stores track each effect's progress.
  The placement reserves dishes in parallel, runs its nested payment and
  confirms the order. Follow the active payment
  through `Placements.instances.at($restaurantName).instance.models.Payments`.
- A failed step triggers compensation in reverse order. Open the app with
  `?fail=reserve` and order duck breast to see the rollback.

```bash
pnpm --filter @examples/food dev
pnpm --filter @examples/food test
```
