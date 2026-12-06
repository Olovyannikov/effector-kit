# Food order on `@effector-tools/models`

Pick a restaurant, choose a dish with its additives, collect an order, place
it. The interface and the data repeat the
[food-order](https://github.com/effector/model/tree/main/apps/food-order)
reference application; on top of it there are a filter by cuisine, required
additives that are really required, and a dish that opens with what was
chosen for it.

What it shows — a model and collections side by side: the menu is plain data
from a backend and lives in collections, what has behaviour is a model.

- `normalize` — nested data from a backend put into two collections:
  restaurants and their dishes, a `child` relation
- a lens with a source — the filter by cuisine
- a model `Orders` — one order per restaurant with its lines, its total and
  how it is placed; the lines join what was chosen with the menu
- a long transaction — placing an order: every dish is reserved in parallel,
  then the payment and the confirmation; a failed step undoes the ones before
  it in the reverse order. `Placements.effect` brings up an instance for the
  time of the transaction, so its steps are temporary state; the payment is a
  nested transaction with an instance of its own (`Payments.effect`)
- the kitchen of the mocks has run out of the duck breast: an order with it
  shows the rollback
- an order on its way is closed for changes instead of aborting the
  transaction — the money may have been taken already
- regular effector units (`$route`, the draft of a dish, effects) next to
  models

```bash
pnpm --filter @examples/food dev
pnpm --filter @examples/food test
```
