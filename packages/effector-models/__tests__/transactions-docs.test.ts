import { allSettled, createEffect, createEvent, fork, sample } from 'effector';
import { expect, test } from 'vitest';

import { collection, collectionState } from '../lib';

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
  const Columns = collection({
    name: `${name}-columns`,
    defaults: { title: '', cardIds: [] } as Column,
  });
  const Cards = collection({
    name: `${name}-cards`,
    defaults: { title: '', columnId: '' },
  });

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

  // Откат: те же три изменения в обратную сторону.
  sample({
    clock: moveCardFx.fail,
    fn: ({ params: { card, from } }) => ({
      id: card,
      data: { columnId: from },
    }),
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

  const scopeWith = (handler: () => Promise<void>) =>
    fork({
      values: [
        [
          Columns.$state,
          collectionState({
            todo: { title: 'To do', cardIds: ['a', 'b', 'c'] },
            done: { title: 'Done', cardIds: [] },
          }),
        ],
        [
          Cards.$state,
          collectionState({
            a: { title: 'A', columnId: 'todo' },
            b: { title: 'B', columnId: 'todo' },
            c: { title: 'C', columnId: 'todo' },
          }),
        ],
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

  expect(scope.getState(Cards.$instances)['a']?.columnId).toBe('done');
  expect(scope.getState(Columns.$instances)).toMatchObject({
    todo: { cardIds: ['b', 'c'] },
    done: { cardIds: ['a'] },
  });

  reject();
  await allSettled(scope);

  expect(scope.getState(Cards.$instances)['a']?.columnId).toBe('todo');
  // Откат вернул карточку в колонку, но не на её место: она была первой.
  expect(scope.getState(Columns.$instances)).toMatchObject({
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
  expect(scope.getState(Cards.$instances)['nobody']).toBeUndefined();
  expect(scope.getState(Columns.$instances)['done']?.cardIds).toEqual([
    'nobody',
  ]);
});
