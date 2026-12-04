# Food order on `@effector-tools/models`

Pick a restaurant, choose a dish with its additives, collect an order, place
it. The interface and the data repeat the
[food-order](https://github.com/effector/model/tree/main/apps/food-order)
reference application; on top of it there are a filter by cuisine, required
additives that are really required, and a dish that opens with what was
chosen for it.

What it shows:

- `normalize` — nested data from a backend put into two models: restaurants
  and their dishes, a `child` relation
- a lens with a source — the filter by cuisine
- a model with `autoCreate` for the additives being chosen
- one order per restaurant; `child` deletes its dishes together with it
- `computed` — a row of an order joined with the menu, and the total over
  the rows
- `task` — placing an order: per order; an order on its way is closed for
  changes instead of aborting the request — the backend may have accepted it
  already
- regular effector units (`$route`, effects) next to models

```bash
pnpm --filter @examples/food dev
pnpm --filter @examples/food test
```
