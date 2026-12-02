# Examples

Complete applications live in the
[`apps`](https://github.com/Olovyannikov/effector-kit/tree/main/apps)
directory. Each one has model tests and a UI test.

## Todo list

[`apps/todo-list`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/todo-list)

A todo list with subtasks.

- a todo is a model instance
- subtasks are a [`child`](./guide/composition#child) collection
- "mark all" and "clear completed" are [lenses](./guide/lenses)
- the list is rendered with `useModel(model, lens)`

## Food order

[`apps/food-order`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/food-order)

Pick a restaurant, collect an order, place it.

- one order per restaurant, bound by id with `retain: true`, survives
  navigation
- order lines are a `child` collection
- a regular effect deletes the order when it is placed

## Tickets order

[`apps/tickets-order`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/tickets-order)

A booking with adults and children that have different documents.

- two models handled as one collection with
  [`union`](./guide/composition#union)
- the booking tracks passengers with a [`ref`](./guide/composition#ref)
- `lens.match` routes one action to different fields
- the booking is created on an explicit `appStarted` event

## Run locally

```bash
git clone https://github.com/Olovyannikov/effector-kit.git
cd effector-kit
pnpm install
pnpm --filter @effector-kit/todo-list-app dev
```
