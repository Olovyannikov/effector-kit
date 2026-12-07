# Several models in one action

::: tip In short
There is no `transaction` in `@effector-tools/models`, and none is planned:
[`perform`](https://effector.dev/en/api/effector/perform/) from the
Effector core already gives what it would give for one synchronous action,
and a transaction that takes time is written with
[`createAsyncAction`](#long-transaction). This page shows the problem, both solutions,
and why a separate primitive was considered and dropped.
:::

## The problem

One action of a user often changes several models at once and is then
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

// The write: three changes in two models.
sample({
  clock: cardMoved,
  fn: ({ card, to }) => ({ id: card, data: { columnId: to } }),
  target: Cards.update,
});
sample({
  clock: cardMoved,
  fn: ({ card, from }) => ({ id: from, data: without(card) }),
  target: Columns.update,
});
sample({
  clock: cardMoved,
  fn: ({ card, to }) => ({ id: to, data: withCard(card) }),
  target: Columns.update,
});
sample({ clock: cardMoved, target: moveCardFx });

// The rollback: the same three changes backwards.
sample({
  clock: moveCardFx.fail,
  fn: ({ params: { card, from } }) => ({ id: card, data: { columnId: from } }),
  target: Cards.update,
});
sample({
  clock: moveCardFx.fail,
  fn: ({ params: { card, to } }) => ({ id: to, data: without(card) }),
  target: Columns.update,
});
sample({
  clock: moveCardFx.fail,
  fn: ({ params: { card, from } }) => ({ id: from, data: withCard(card) }),
  target: Columns.update,
});
```

This works, and a test in the repository runs exactly this code. What is
inconvenient about it:

- **The rollback is not exact.** It mirrors the write, so the card comes
  back to its column but not to its place: it was first and returns last.
- **The write can be applied partly.** If the card no longer exists,
  `Cards.update` reports `missed`, and both columns change anyway: a column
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
  source: { cards: Cards.$instances, columns: Columns.$instances },
  target: { card: Cards.update, columns: Columns.upsert, moveCardFx },
  action: (target, { cards, columns }, { card, from, to }: Move) => {
    const source = columns[from];
    const destination = columns[to];

    if (!cards[card] || !source || !destination) return;

    target.card({ id: card, data: { columnId: to } });
    target.columns([
      { id: from, data: { cardIds: source.cardIds.filter(id => id !== card) } },
      { id: to, data: { cardIds: [...destination.cardIds, card] } },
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
  source: { cards: Cards.$instances, columns: Columns.$instances },
  target: { card: Cards.update, columns: Columns.upsert },
  action: (target, { cards, columns }, { params }) => {
    const { card, from, to, before } = params;

    if (cards[card]) target.card({ id: card, data: { columnId: from } });

    target.columns(
      [
        { id: from, data: { cardIds: before.from } },
        { id: to, data: { cardIds: before.to } },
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
  source: { stock: Stock.$instances },
  target: {
    reserveFx,
    releaseFx,
    payFx,
    stockUpdated: Stock.update,
    orderCreated: Orders.create,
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
        target.stockUpdated({ id: item, data: reserved(+1) });
        undo.push(async () => {
          await target.releaseFx(item);
          target.stockUpdated({ id: item, data: reserved(-1) });
        });
      }

      // The nested transaction is an ordinary effect among the targets.
      const payment = await target.payFx(cart.total);

      target.orderCreated({
        id: payment,
        data: { items: cart.items, payment },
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

When several transactions run at once and each has a state to show, the
state belongs to an instance. An
[effect that owns an instance](./models#setup-effect) brings it up for
the time of the transaction and removes it at the end
([how it works](./models#setup-effect-how)):

```ts
type Step = 'reserving' | 'paying' | 'rolling back';

const Checkouts = model(
  () => {
    const stepChanged = createEvent<Step>();
    // Temporary state: it exists only while the transaction runs.
    const $step = createStore<Step>('reserving').on(
      stepChanged,
      (_, step) => step,
    );

    return { step: $step, stepChanged };
  },
  { serialize: 'ignore' },
);

// The effect owns the instance: it brings it up for the time of the
// transaction and removes it at the end.
const visibleCheckoutFx = Checkouts.effect(async (run, cart: Cart) => {
  const undo: (() => Promise<unknown>)[] = [];

  try {
    // Here the items may be reserved in parallel.
    const reservations = await Promise.allSettled(
      cart.items.map(async item => {
        await run.call(() => reserveFx(item));
        undo.push(() => run.call(() => releaseFx(item)));
      }),
    );

    if (reservations.some(result => result.status === 'rejected')) {
      throw new Error('Reservation failed');
    }

    run.api.stepChanged('paying');

    return await run.call(() => payFx(cart.total));
  } catch (error) {
    run.api.stepChanged('rolling back');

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
});
```

- `Checkouts.$instances` is the list of the transactions that run now, each
  with its step; when a transaction ends, its instance and its units are
  gone, and with `serialize: 'ignore'` nothing of it gets into a snapshot
- `run.api` is the units of the instance; everything else is called through
  `run.call`, which keeps the scope after `await`
- the nested `payFx` is the same effect as above: the two ways combine
- there is no limit of one call per tick here, so the items are reserved in
  parallel

The [food order](./examples#food-order) example places an order this way,
with the payment as a nested transaction that has an instance of its own.

Both ways are the saga pattern, not isolation. Other code may change the
same models while the transaction is on the way, and an undo that fails
leaves the state half rolled back — handle it in the handler as the task
requires.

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
