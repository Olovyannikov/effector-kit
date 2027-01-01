import { allSettled, createEffect, createEvent, fork, sample } from 'effector';
import { expect, test } from 'vitest';

import { model } from '../../lib/legacy';

// Сервер: каждый запрос — свой scope, и после ответа он больше никому не нужен.
// Юниты экземпляров общие для всех scope; они не должны копиться от запроса к запросу.

const collect = async () => {
  const gc = (globalThis as { gc?: () => void }).gc;

  expect(gc, 'run the tests with --expose-gc').toBeTypeOf('function');

  for (let round = 0; round < 10; round += 1) {
    gc!();
    await new Promise(resolve => setTimeout(resolve, 5));
  }
};

test('юниты экземпляров освобождаются, когда scope запроса больше не нужен', async () => {
  const reached: string[] = [];
  const ping = createEvent();
  const Rows = model(
    ({ id }) => {
      const pingFx = createEffect(() => {
        reached.push(id ?? '');
      });

      // Подписка без `$active`: так видно, чьи юниты ещё живы в процессе.
      sample({ clock: ping, target: pingFx });

      return {};
    },
    { name: 'ssr-memory' },
  );

  // Запрос, который ещё не закончился: его scope жив.
  const live = fork();

  await allSettled(Rows.create, { scope: live, params: 'kept' });

  // Двадцать завершившихся запросов с разными id; экземпляры не удалялись.
  // Scope создаётся в отдельной функции: переменная цикла в самом тесте могла бы
  // держать последний из них.
  const handle = async (id: string) => {
    await allSettled(Rows.create, { scope: fork(), params: id });
  };

  for (let index = 0; index < 20; index += 1) {
    await handle(`request-${index}`);
  }

  await collect();

  reached.length = 0;
  await allSettled(ping, { scope: fork() });

  // Остались только юниты живого scope.
  expect(reached).toEqual(['kept']);
  expect(live.getState(Rows.$ids)).toEqual(['kept']);
});
