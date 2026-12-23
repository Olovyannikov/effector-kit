# Several models in one action

::: tip Choose an action
Use [`perform`](#with-perform) for a synchronous update across object models in Effector 23.5+. For a sequence of requests see [`createAsyncAction`](#long-transaction). When each run needs its own visible state, use [`spawn`](./models#setup-effect) to create a temporary model instance.
:::

## The problem

One action of a user often changes several object models at once and is then
confirmed by a server. A card of a board is dragged to another column: the
card gets a new column, the old column loses the card, the new one gains
it. The interface should change at once and return to what it was if the
server refuses.

### With `sample`

```ts
interface Move {
  card: string;
  from: string;
  to: string;
}

const without = (card: string) => (column: Column) => ({
  ...column,
  cardIds: column.cardIds.filter(id => id !== card),
});
const withCard = (card: string) => (column: Column) => ({
  ...column,
  cardIds: [...column.cardIds, card],
});

// The write: three changes in two object models.
sample({
  clock: cardMoved,
  fn: ({ card, to }) => ({ id: card, payload: { columnId: to } }),
  target: Cards.instances.update,
});
sample({
  clock: cardMoved,
  fn: ({ card, from }) => ({ id: from, payload: without(card) }),
  target: Columns.instances.update,
});
sample({
  clock: cardMoved,
  fn: ({ card, to }) => ({ id: to, payload: withCard(card) }),
  target: Columns.instances.update,
});
sample({ clock: cardMoved, target: moveCardFx });

// The rollback: the same three changes backwards.
sample({
  clock: moveCardFx.fail,
  fn: ({ params: { card, from } }) => ({ id: card, payload: { columnId: from } }),
  target: Cards.instances.update,
});
sample({
  clock: moveCardFx.fail,
  fn: ({ params: { card, to } }) => ({ id: to, payload: without(card) }),
  target: Columns.instances.update,
});
sample({
  clock: moveCardFx.fail,
  fn: ({ params: { card, from } }) => ({ id: from, payload: withCard(card) }),
  target: Columns.instances.update,
});
```

This works, and a test in the repository runs exactly this code. What is
inconvenient about it:

- **The rollback is not exact.** It mirrors the write, so the card comes
  back to its column but not to its place: it was first and returns last.
- **The write can be applied partly.** If the card no longer exists,
  `Cards.instances.update` skips the write, and both columns change anyway: a column
  now refers to a card that is not there.
- **Seven `sample` for one action**, and the write and the rollback have to
  be kept in sync by hand.

## With `perform`

`perform` (Effector 23.5.0 and later) describes one synchronous action as a
function: it reads `source`, decides, and calls the units of `target`. The
calls are collected and applied together after the function returns — or
not at all, if it returned early or threw.

```ts
interface Request extends Move {
  /** The lists of the columns before the move — for the rollback. */
  before: { from: string[]; to: string[] };
}

const moveCardFx = createEffect<Request, void>(/* ... */);

// The write: all or nothing. If something is missing, the action does nothing.
const cardMoved = perform({
  source: { cards: Cards.instances.$state, columns: Columns.instances.$state },
  target: { card: Cards.instances.update, columns: Columns.instances.upsert, moveCardFx },
  action: (target, { cards, columns }, { card, from, to }: Move) => {
    const source = columns[from];
    const destination = columns[to];

    if (!cards[card] || !source || !destination) return;

    target.card({ id: card, payload: { columnId: to } });
    target.columns([
      { id: from, payload: { cardIds: source.cardIds.filter(id => id !== card) } },
      { id: to, payload: { cardIds: [...destination.cardIds, card] } },
    ]);
    target.moveCardFx({
      card,
      from,
      to,
      before: { from: source.cardIds, to: destination.cardIds },
    });
  },
});

// The rollback: the previous lists return as they were.
perform({
  clock: moveCardFx.fail,
  source: { cards: Cards.instances.$state, columns: Columns.instances.$state },
  target: { card: Cards.instances.update, columns: Columns.instances.upsert },
  action: (target, { cards, columns }, { params }) => {
    const { card, from, to, before } = params;

    if (cards[card]) target.card({ id: card, payload: { columnId: from } });

    target.columns(
      [
        { id: from, payload: { cardIds: before.from } },
        { id: to, payload: { cardIds: before.to } },
      ].filter(({ id }) => columns[id] !== undefined),
    );
  },
});
```

The same two tests run this code, and both drawbacks are gone:

- **All or nothing.** The action checks what it needs in `source` and
  returns before the first call. Nothing is written and no request is sent.
- **An exact rollback.** The request carries the lists as they were, so the
  card returns to its place.
- **Two units instead of seven.** The write is one function, the rollback
  is another, and both are read top to bottom.

What to keep in mind:

- **A target is called once per action.** Two columns are therefore one
  call of `upsert` with a list, not two calls of `update`.
- **The rollback returns the whole value.** If somebody changed the list of
  a column while the request was on the way, that change is lost. To avoid
  it, pass what the action wrote next to `before` and return a field only
  when it still holds that value.
- **`action` is synchronous.** An asynchronous step is an effect in
  `target`, and what follows it is another `perform` on its `done` or
  `fail`, as above.

When a scenario is a chain of several requests with a decision after each,
[`createAsyncAction`](https://github.com/AlexeyDuybo/effector-action#createasyncaction)
from `effector-action` lets it be written as one `async` function with
`try`/`catch`. It is a separate package, and its targets also accept one
call per tick.

## A long transaction {#long-transaction}

`perform` covers one synchronous action. A transaction that takes time —
several requests, a decision after each step, a transaction inside a
transaction — is written with
[`createAsyncAction`](https://github.com/AlexeyDuybo/effector-action#createasyncaction)
from `effector-action`. Like `perform`, it declares what it reads and what it
calls, and the calls work after `await`.

Placing an order: check the stock, reserve every item, pay, and write the
order. If any step fails, everything done before it is undone in the reverse
order. The payment is a transaction of its own, with two requests and its
own undo; the checkout calls it as one of its targets.

```ts
const reserved =
  (by: number) => (state: { left: number; reserved: number }) => ({
    ...state,
    reserved: state.reserved + by,
  });

// A nested transaction: two requests and its own undo. The type is given by
// hand: the effect of an action has `unknown` as its error, and without it a
// target loses the type of the result.
const payFx = createAsyncAction({
  target: { authorizeFx, captureFx, voidFx },
  fn: async (target, amount: number) => {
    const authorization = await target.authorizeFx(amount);

    try {
      await target.captureFx(authorization);

      return authorization;
    } catch (error) {
      // The payment undoes its own step and reports the failure upwards.
      await target.voidFx(authorization);

      throw error;
    }
  },
}) as Effect<number, string>;

const checkoutFx = createAsyncAction({
  source: { stock: Stock.instances.$state },
  target: {
    reserveFx,
    releaseFx,
    payFx,
    stockUpdated: Stock.instances.update,
    orderCreated: Orders.instances.create,
  },
  fn: async (target, getSource, cart: Cart) => {
    // What to undo if a later step fails.
    const undo: (() => Promise<void>)[] = [];

    try {
      // A check before the first change.
      const { stock } = await getSource();

      if (cart.items.some(item => (stock[item]?.left ?? 0) < 1)) {
        throw new Error('Out of stock');
      }

      for (const item of cart.items) {
        await target.reserveFx(item);
        // A change in a model of data is a step of the transaction too, with its undo.
        target.stockUpdated({ id: item, payload: reserved(+1) });
        undo.push(async () => {
          await target.releaseFx(item);
          target.stockUpdated({ id: item, payload: reserved(-1) });
        });
      }

      // The nested transaction is an ordinary effect among the targets.
      const payment = await target.payFx(cart.total);

      target.orderCreated({
        id: payment,
        payload: { items: cart.items, payment },
      });

      return payment;
    } catch (error) {
      // Every step is undone even if one of them fails.
      for (const step of undo.reverse()) {
        try {
          await step();
        } catch (undoError) {
          console.error(undoError);
        }
      }

      throw error;
    }
  },
});
```

No model is needed for the transaction itself: what has to be undone is a
plain variable of the handler, and the rest of the application sees one
effect — `checkoutFx.done`, `checkoutFx.fail`, `checkoutFx.pending`.

A target is called once per tick, so the items are reserved one after
another; several requests at once are one effect that takes a list.

### Showing the progress

When there is one transaction at a time, its step is an ordinary store among
the targets:

```ts
target: { $step, reserveFx, payFx },
// ...
target.$step('paying');
```

In [Food](./examples#food-order), two restaurants can process orders at the same time. Each placement owns its progress stores. Inside `Placements`, `attach({ effect: reserveFx })` creates a local `reserveDishFx`, so only that restaurant's reservations affect its counter. The stores track the effects directly.

```ts
const $reserved = createStore(0)
  .on(reserveDishFx.done, count => count + 1)
  .on(releaseDishFx.done, count => count - 1);
const $step = createStore<PlacementStep>('reserving')
  .on(payFx, () => 'paying')
  .on(confirmFx, () => 'confirming')
  .on([refundPaymentFx, releaseDishFx], () => 'rolling back');
```

The local `placeFx` waits for all reservations, starts a nested payment and confirms the order. The reservation effect uses `Promise.allSettled` so any late success is included in a rollback. Keeping that native promise inside `reserveAllFx` lets `placeFx` await an Effector effect and continue in the same scope. Return `placeFx` from the model and [give each call an instance](./models#setup-effect) keyed by restaurant.

```ts
const placeOrderFx = spawn(Placements.placeFx, {
  key: ({ order }) => order.restaurant,
})
```

`Placements.instances.$state` contains each active order's progress. The instance disappears when the call settles. This is a saga. Other code can change shared data while the requests are in flight, and a failed compensation may need a retry.

## Why not a `transaction` primitive

A dedicated function was sketched first:

```ts
const cardMove = transaction({
  models: { cards: Cards, columns: Columns },
  write: ({ cards, columns }, { card, from, to }: Move) => {
    cards.update(card, { columnId: to });
    columns.update(from, without(card));
    columns.update(to, withCard(card));
  },
  effect: moveCardFx,
});
```

It would check the writes before applying them and roll them back by
fields. Compared with `perform`:

| | `perform` | `transaction` |
| --- | --- | --- |
| All or nothing at the start | yes: an early return or an exception | yes |
| Rollback | written by hand, about ten lines | automatic, by fields |
| Where it lives | the Effector core | one more API of this package |
| What it works with | any units | models only |
| Deletion with a cascade over relations | written by hand | cannot be restored either |

The only gain is the automatic rollback, and it costs a new concept with
its own rules: drafts, conflicts, what a failure carries. That is not
enough. If the rollback by fields turns out to be needed in several
applications, a small helper that builds such a rollback is a better
candidate than a primitive.

## Do you need an optimistic write at all

Often not.

- **The change lives in one instance.** Keep the order of cards in one
  board instance: a [model](./models#setup) writes and rolls back
  inside it, as the [notes](./examples#notes-optimistic-creation) example
  does.
- **The server is the source of truth.** For money, stock or anything where
  showing a wrong value is worse than showing a spinner, write the answer
  of the server with `set` or `upsert` when the request is done.
- **The rollback may be rough.** If "the card returns to the end of the
  column" is acceptable, the first version is already the solution.
