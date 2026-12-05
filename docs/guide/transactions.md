# Several models in one action

::: tip In short
There is no `transaction` in `@effector-tools/models`, and none is planned:
[`perform`](https://effector.dev/en/api/effector/perform/) from the
Effector core already gives what it would give for one synchronous action,
and a transaction that takes time is written as a
[process](#long-transaction). This page shows the problem, both solutions,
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
  when it still holds that value — the rule
  [`task`](./keyed-models#tasks) follows for `optimistic`.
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
several requests, a branch, a decision after each step, a transaction inside
a transaction — is a process, and a process is written as an
[effect that owns an instance](./keyed-models#setup-effect).

Placing an order: check the stock, reserve every item in parallel, pay, and
write the order. If any step fails, everything done before it is undone in
the reverse order.

The payment is a transaction of its own, with two requests and its own undo:

```ts
const Payments = model(
  () => {
    const stepChanged = createEvent<'authorizing' | 'capturing'>();
    const $step = createStore<'authorizing' | 'capturing'>('authorizing').on(
      stepChanged,
      (_, step) => step,
    );

    return { step: $step, stepChanged };
  },
  { serialize: 'ignore' },
);

const payFx = Payments.effect(async (run, amount: number) => {
  const authorization = await run.call(() => authorizeFx(amount));

  try {
    run.api.stepChanged('capturing');
    await run.call(() => captureFx(authorization));

    return authorization;
  } catch (error) {
    // The payment undoes its own step and reports the failure upwards.
    await run.call(() => voidFx(authorization));

    throw error;
  }
});
```

The checkout calls it as one of its steps:

```ts
type Step = 'reserving' | 'paying' | 'placing' | 'rolling back';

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

interface Cart {
  items: string[];
  total: number;
}

const checkoutFx = Checkouts.effect(async (run, cart: Cart) => {
  // What to undo if a later step fails.
  const undo: (() => Promise<unknown>)[] = [];

  try {
    // A check before the first change: the state of another model is read.
    const stock = await run.read(Stock.$instances);

    if (cart.items.some(item => (stock[item]?.left ?? 0) < 1)) {
      throw new Error('Out of stock');
    }

    // A branched step: the items are reserved in parallel.
    const reservations = await Promise.allSettled(
      cart.items.map(async item => {
        await run.call(() => reserveFx(item));
        undo.push(() => run.call(() => releaseFx(item)));

        // A change in a model of data is a step of the transaction too, with its undo.
        await run.call(() =>
          Stock.update({
            id: item,
            data: state => ({ ...state, reserved: state.reserved + 1 }),
          }),
        );
        undo.push(() =>
          run.call(() =>
            Stock.update({
              id: item,
              data: state => ({ ...state, reserved: state.reserved - 1 }),
            }),
          ),
        );
      }),
    );

    if (reservations.some(result => result.status === 'rejected')) {
      throw new Error('Reservation failed');
    }

    // A nested transaction: it has its own instance and its own undo.
    run.api.stepChanged('paying');

    const payment = await run.call(() => payFx(cart.total));

    run.api.stepChanged('placing');
    await run.call(() =>
      Orders.create({ id: payment, data: { items: cart.items, payment } }),
    );

    return payment;
  } catch (error) {
    run.api.stepChanged('rolling back');

    for (const step of undo.reverse()) {
      await step();
    }

    throw error;
  }
});
```

What the instance gives here:

- **Temporary state.** `$step` exists only while the transaction runs, and
  the screen shows it from `Checkouts.$instances`. What nobody has to see is
  a plain variable of the handler, like `undo`. When the effect ends, the
  instance and its units are gone; with `serialize: 'ignore'` nothing of it
  gets into a snapshot.
- **Calls in the scope of the run.** `run.call` runs a function in the scope
  of the effect at any moment, also after `await`: requests, events of
  other models, a nested transaction. `run.read` reads any store.
- **Nesting.** `payFx` is an ordinary effect with an instance of its own.
  While it runs, both transactions are seen — each in its collection, each
  with its state. A failure of the nested one comes to the outer one as an
  exception after the nested one has undone its own steps.
- **The rest of the application sees one effect.** `checkoutFx.done` and
  `checkoutFx.fail` are used in `sample` as usual.

What it does not give: this is the saga pattern, not isolation. Other code
may change the same models while the transaction is on the way, and an undo
that fails leaves the state half rolled back — handle it in the handler as
the task requires.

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
  board instance, and [`task`](./keyed-models#tasks) with `optimistic` is
  enough.
- **The server is the source of truth.** For money, stock or anything where
  showing a wrong value is worse than showing a spinner, write the answer
  of the server with `set` or `upsert` when the request is done.
- **The rollback may be rough.** If "the card returns to the end of the
  column" is acceptable, the first version is already the solution.
