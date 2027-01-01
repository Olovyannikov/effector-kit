import { allSettled, createEffect, fork, perform } from 'effector';
import { expect, test } from 'vitest';

import { model } from '../../lib';

// Код из рассуждения о транзакциях (docs/guide/transactions.md, «Через perform»):
// тот же, что на странице.

interface Column {
  title: string;
  cardIds: string[];
}

interface Move {
  card: string;
  from: string;
  to: string;
}

interface Request extends Move {
  /** Списки колонок до переноса — для отката. */
  before: { from: string[]; to: string[] };
}

const setup = (name: string) => {
  const Columns = model(
    { title: '', cardIds: [] } as Column,
    {},
    { name: `${name}-columns` },
  );
  const Cards = model(
    { title: '', columnId: '' },
    {},
    { name: `${name}-cards` },
  );
  const moveCardFx = createEffect<Request, void>(() => {});

  // Запись: всё или ничего. Чего-то нет — действие не делает ничего.
  const cardMoved = perform({
    source: {
      cards: Cards.instances.$state,
      columns: Columns.instances.$state,
    },
    target: {
      card: Cards.instances.update,
      columns: Columns.instances.upsert,
      moveCardFx,
    },
    action: (target, { cards, columns }, { card, from, to }: Move) => {
      const source = columns[from];
      const destination = columns[to];

      if (!cards[card] || !source || !destination) return;

      target.card({ id: card, payload: { columnId: to } });
      target.columns([
        {
          id: from,
          payload: { cardIds: source.cardIds.filter(id => id !== card) },
        },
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

  // Откат: прежние списки возвращаются как были.
  perform({
    clock: moveCardFx.fail,
    source: {
      cards: Cards.instances.$state,
      columns: Columns.instances.$state,
    },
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

  const scopeWith = (handler: () => Promise<void>) =>
    fork({
      values: [
        Columns.instances.seed({
          todo: { title: 'To do', cardIds: ['a', 'b', 'c'] },
          done: { title: 'Done', cardIds: [] },
        }),
        Cards.instances.seed({
          a: { title: 'A', columnId: 'todo' },
          b: { title: 'B', columnId: 'todo' },
          c: { title: 'C', columnId: 'todo' },
        }),
      ],
      handlers: [[moveCardFx, handler]],
    });

  return { Columns, Cards, cardMoved, scopeWith };
};

test('perform: запись в обе модели и точный откат при ошибке', async () => {
  const { Columns, Cards, cardMoved, scopeWith } = setup('perform-docs');
  let reject = (): void => {};
  const scope = scopeWith(
    () => new Promise<void>((_, fail) => (reject = () => fail(new Error()))),
  );

  void allSettled(cardMoved, {
    scope,
    params: { card: 'a', from: 'todo', to: 'done' },
  });
  await new Promise(resolve => setTimeout(resolve, 0));

  expect(scope.getState(Cards.instances.$state)['a']?.columnId).toBe('done');
  expect(scope.getState(Columns.instances.$state)).toMatchObject({
    todo: { cardIds: ['b', 'c'] },
    done: { cardIds: ['a'] },
  });

  reject();
  await allSettled(scope);

  // Карточка вернулась на своё место.
  expect(scope.getState(Cards.instances.$state)['a']?.columnId).toBe('todo');
  expect(scope.getState(Columns.instances.$state)).toMatchObject({
    todo: { cardIds: ['a', 'b', 'c'] },
    done: { cardIds: [] },
  });
});

test('perform: если экземпляра нет, не пишется ничего и запрос не уходит', async () => {
  const { Columns, cardMoved, scopeWith } = setup('perform-docs-missing');
  let calls = 0;
  const scope = scopeWith(async () => {
    calls += 1;
  });
  const before = scope.getState(Columns.instances.$state);

  await allSettled(cardMoved, {
    scope,
    params: { card: 'nobody', from: 'todo', to: 'done' },
  });

  expect(scope.getState(Columns.instances.$state)).toBe(before);
  expect(calls).toBe(0);
});
