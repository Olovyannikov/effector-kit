import {
  allSettled,
  createEvent,
  createStore,
  fork,
  scopeBind,
  serialize,
  type Scope,
} from 'effector';
import { describe, expect, test } from 'vitest';

import { model } from '../../lib/legacy';

const counters = (name: string) =>
  model(
    () => {
      const inc = createEvent();
      const $count = createStore(0, { sid: 'count' }).on(inc, n => n + 1);

      return { count: $count, inc };
    },
    { name },
  );

type Counters = ReturnType<typeof counters>;

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

// Сервер — другой процесс: модель с тем же именем, но своими юнитами. На клиенте
// экземпляр есть только в scope из `fork({ values })`.
const hydrated = async (name: string) => {
  const OnServer = counters(name);
  const server = fork();

  await allSettled(OnServer.create, { scope: server, params: 'a' });
  await allSettled(OnServer.events.inc, { scope: server, params: { id: 'a' } });

  return [counters(name), fork({ values: serialize(server) })] as const;
};

// Другой scope в том же процессе создаёт и удаляет тот же id.
const anotherScopeTouches = async (Counters: Counters) => {
  const other = fork();

  await allSettled(Counters.create, { scope: other, params: 'a' });
  await allSettled(Counters.delete, { scope: other, params: 'a' });
  await tick();
};

const expectAlive = async (Counters: Counters, client: Scope) => {
  expect(() => Counters.instance('a')).not.toThrow();

  await allSettled(Counters.events.inc, { scope: client, params: { id: 'a' } });

  expect(client.getState(Counters.$instances).a?.count).toBeGreaterThan(1);
};

describe('id из fork({ values }) и другие scope', () => {
  test('вызов через events делает scope владельцем', async () => {
    const [Counters, client] = await hydrated('hk-events');

    await allSettled(Counters.events.inc, {
      scope: client,
      params: { id: 'a' },
    });
    await anotherScopeTouches(Counters);

    await expectAlive(Counters, client);
  });

  test('изменение экземпляра через его юниты делает scope владельцем', async () => {
    const [Counters, client] = await hydrated('hk-units');

    scopeBind(Counters.instance('a').inc, { scope: client })();
    await allSettled(client);
    await anotherScopeTouches(Counters);

    await expectAlive(Counters, client);
  });

  test('явный create для пришедших id: их состояние сохраняется', async () => {
    const [Counters, client] = await hydrated('hk-create');

    await allSettled(Counters.create, { scope: client, params: 'a' });
    expect(client.getState(Counters.$instances).a?.count).toBe(1);
    await anotherScopeTouches(Counters);

    await expectAlive(Counters, client);
  });

  test('владение считается один раз: после удаления юниты уничтожаются', async () => {
    const [Counters, client] = await hydrated('hk-once');

    await allSettled(Counters.events.inc, {
      scope: client,
      params: [{ id: 'a' }, { id: 'a' }],
    });
    await allSettled(Counters.create, { scope: client, params: 'a' });

    const before = Counters.instance('a');

    await allSettled(Counters.delete, { scope: client, params: 'a' });
    await tick();

    expect(Counters.instance('a')).not.toBe(before);
  });
});
