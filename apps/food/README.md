# Food order on `@effector-tools/models`

The menu uses collections. Orders, placements and payments use dynamic models. The example builds on the
[food-order](https://github.com/effector/model/tree/main/apps/food-order)
reference application.

- `normalize` loads restaurants and dishes into related collections.
- Each restaurant has an order with its own lines and total. Changes are
  locked while the restaurant processes the order. [orders.ts](./src/model/orders.ts)
  uses `Orders.instances.at($restaurantName)` to read and submit the selected order.
- [placement.ts](./src/model/placement.ts) uses `spawn(Placements.placeFx)` and
  `spawn(Payments.payFx)`. Local stores track each effect's progress.
  The placement reserves dishes in parallel, runs its nested payment and
  confirms the order. Follow the active payment
  through `Placements.instances.at($restaurantName).Payments`.
- A failed step triggers compensation in reverse order. Open the app with
  `?fail=reserve` and order duck breast to see the rollback.

```bash
pnpm --filter @examples/food dev
pnpm --filter @examples/food test
```
