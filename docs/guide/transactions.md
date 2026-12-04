# Transactions: a design note

::: warning Not implemented
There is no `transaction` in `@effector-tools/models`. This page is a
discussion: what problem it would solve, what a minimal API could look
like, and what has to become clear before it is worth adding.
:::

## The problem

One action of a user often changes several models at once and is then
confirmed by a server. A card of a board is dragged to another column: the
card gets a new column, the old column loses the card, the new one gains
it. The interface should change at once and return to what it was if the
server refuses.

### How it is written now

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

- **The rollback is written by hand and is not exact.** It mirrors the
  write, so the card comes back to its column but not to its place: it was
  first and returns last. To restore the place, the position has to be
  remembered somewhere for the time of the request.
- **The write can be applied partly.** If the card no longer exists,
  `Cards.update` reports `missed`, and both columns change anyway: a column
  now refers to a card that is not there.
- **Seven `sample` for one action.** The number grows with every model the
  action touches, and the write and the rollback have to be kept in sync by
  hand.

One thing is *not* a problem, and a transaction is not needed for it:
several writes made in one tick are already seen together. A `combine` over
both models is computed once, and a component rerenders once. Effector
gives this for free.

[`task`](./keyed-models#tasks) with `optimistic` solves the same for one
instance of one model: it writes at once and rolls back by fields. A
transaction would be the same idea across several instances and models.

## What a transaction would be

Two guarantees, and nothing more:

1. **All or nothing at the start.** Either every write of the action is
   applied, or none.
2. **A joint rollback.** If the effect fails, everything the action wrote
   is returned together.

This is not a database transaction. There is no isolation — other code may
write to the same instances while the request is on the way — and nothing
is kept between sessions.

## A minimal API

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

sample({ clock: cardMoved, target: cardMove.start });
```

```ts
function transaction(config: {
  models: Record<string, Model>;
  write: (drafts, params: Params) => void;
  effect?: Effect<Params, Done, Fail>;
}): {
  start: EventCallable<Params>;
  done: Event<{ params: Params; result: Done }>;
  failed: Event<{ params: Params; error: Fail }>;
  $pending: Store<boolean>;
};

// A draft of one model inside `write`.
interface Draft<State> {
  get(id: string): State | undefined;
  update(id: string, data: Partial<State> | ((state: State) => State)): void;
  create(id: string, data?: Partial<State>): void;
}
```

How it would behave:

- **`write` works with drafts.** Nothing is written to the models until it
  returns. A draft reads its own earlier writes, so two updates of one
  instance compose.
- **A check before the write.** An `update` of a missing instance, a
  `create` with an id that is taken, or an exception inside `write` cancel
  the whole action: nothing is written, the effect does not start,
  `failed` fires.
- **One tick.** All the writes are applied together, like the targets of
  one `sample`.
- **`effect` is optional.** Without it a transaction is a checked write to
  several models, and `done` fires at once.
- **The rollback goes by fields**, as in `task`: a field returns to its
  previous value only if it still holds what the transaction wrote. In the
  example the list `cardIds` of the old column is restored as it was, with
  the card in its place — unless somebody changed that list meanwhile. An
  instance created by the transaction is deleted.
- **Runs are independent.** Several transactions may be on the way at the
  same time; there is no key and no queue.

It can be built on the public API of a model — `$state` to read,
`update`, `create` and `delete` to write — without changes in the core.

## What the minimal version leaves out

| Left out | Why |
| --- | --- |
| `delete` in a draft | a deletion cascades over relations: children go, references are cleaned. Recreating the instance does not bring that back, nor its place in the order |
| Cancelling a run, `signal` | `task` has it; here it needs an answer to "what is the key of a run" first |
| Nested transactions | no use case |
| Isolation, locks, conflict detection | the rollback by fields already avoids overwriting somebody else's change; anything stronger is a different library |
| Instance events in a draft | an `update` with a function covers it; events can be added without changing the rest |

## Do you need it

Often not, and three simpler ways should be tried first.

- **The change lives in one instance.** Keep the order of cards in the card
  itself or in one board instance, and `task` with `optimistic` is enough.
- **The server is the source of truth.** For money, stock or anything where
  showing a wrong value is worse than showing a spinner, do not write
  optimistically: write the answer of the server with `set` or `upsert`
  when the request is done.
- **The rollback may be rough.** If "the card returns to the end of the
  column" is acceptable, the code above is already the solution.

A transaction earns its place when all three are false at once: the change
spans several instances, the interface must not wait, and the rollback has
to be exact.

## Open questions

- **A conflict during the rollback.** A field changed by somebody else
  while the request was on the way is left alone. Should the transaction
  report that the rollback was partial, and how?
- **What `failed` carries.** An error of the check and an error of the
  effect are different things; one event or two?
- **Does it belong here.** The same can be a recipe of thirty lines for
  one application. A primitive is justified by repetition: it will be added
  when two independent examples need it, not earlier.
