import { allSettled, createEffect, createEvent, fork, sample } from 'effector';
import { expect, test } from 'vitest';

import { model } from '../../lib';

// Код из рассуждения о транзакциях (docs/guide/transactions.md, «Через sample»):
// тот же, что на странице. Тест фиксирует и то, чем этот способ неудобен.

interface Column {
  title: string;
  cardIds: string[];
}

interface Move {
  card: string;
  from: string;
  to: string;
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

  const cardMoved = createEvent<Move>();
  const moveCardFx = createEffect<Move, void>(() => {});

  const without = (card: string) => (column: Column) => ({
    ...column,
    cardIds: column.cardIds.filter(id => id !== card),
  });
  const withCard = (card: string) => (column: Column) => ({
    ...column,
    cardIds: [...column.cardIds, card],
  });

  // Запись: три изменения в двух моделях.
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

  // Откат: те же три изменения в обратную сторону.
  sample({
    clock: moveCardFx.fail,
    fn: ({ params: { card, from } }) => ({
      id: card,
      payload: { columnId: from },
    }),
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

test('перенос карточки пишется в обе модели и откатывается при ошибке', async () => {
  const { Columns, Cards, cardMoved, scopeWith } = setup('tx-docs');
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

  expect(scope.getState(Cards.instances.$state)['a']?.columnId).toBe('todo');
  // Откат вернул карточку в колонку, но не на её место: она была первой.
  expect(scope.getState(Columns.instances.$state)).toMatchObject({
    todo: { cardIds: ['b', 'c', 'a'] },
    done: { cardIds: [] },
  });
});

test('запись применяется частично, если одного из экземпляров нет', async () => {
  const { Columns, Cards, cardMoved, scopeWith } = setup('tx-docs-partial');
  const scope = scopeWith(async () => {});

  await allSettled(cardMoved, {
    scope,
    params: { card: 'nobody', from: 'todo', to: 'done' },
  });

  // Карточки нет, а колонка уже ссылается на неё.
  expect(scope.getState(Cards.instances.$state)['nobody']).toBeUndefined();
  expect(scope.getState(Columns.instances.$state)['done']?.cardIds).toEqual([
    'nobody',
  ]);
});
