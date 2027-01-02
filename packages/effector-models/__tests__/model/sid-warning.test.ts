import {
  allSettled,
  createEvent,
  createStore,
  fork,
  sample,
  serialize,
  type StoreWritable,
} from 'effector';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { model } from '../../lib/legacy';

// Внешний стор без sid: в него пишет экземпляр, но он не его.
const $outside = createStore(0, { serialize: 'ignore' });
const $outsideNoSid = createStore(0);
const touched = createEvent<number>();

$outside.on(touched, (_, value) => value);

const notes = (
  name: string,
  stores: () => {
    $title: StoreWritable<string>;
    $pinned: StoreWritable<boolean>;
    $hidden: StoreWritable<number>;
  },
  options: { serialize?: 'ignore' } = {},
) =>
  model(
    () => {
      const titled = createEvent<string>();
      const pin = createEvent();
      // `$hidden` не попадает в интерфейс
      const { $title, $pinned, $hidden } = stores();

      $hidden.on(pin, count => count + 1);
      sample({ clock: pin, fn: () => 1, target: [$outsideNoSid, touched] });
      sample({ clock: $outsideNoSid, target: $hidden });
      $title.on(titled, (_, title) => title);
      $pinned.on(pin, () => true);

      return {
        title: $title,
        pinned: $pinned,
        caps: $title.map(title => title.toUpperCase()),
        titled,
        pin,
      };
    },
    { name, ...options },
  );

const hydrate = async (Notes: ReturnType<typeof notes>) => {
  const server = fork();

  await allSettled(Notes.create, { scope: server, params: 'a' });
  await allSettled(Notes.events.titled, {
    scope: server,
    params: { id: 'a', payload: 'Hi' },
  });

  const client = fork({ values: serialize(server) });

  await allSettled(Notes.events.pin, { scope: client, params: { id: 'a' } });

  return client;
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('предупреждение о сторах без sid', () => {
  test('экземпляр из fork({ values }) меняется, а у сторов нет sid', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const Notes = notes('sid-warn-none', () => ({
      $title: createStore(''),
      $pinned: createStore(false),
      $hidden: createStore(0),
    }));

    await hydrate(Notes);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('"title", "pinned"');
    // внутренний стор без sid посчитан, производный `caps` — нет
    expect(warn.mock.calls[0]![0]).toContain(
      '1 store(s) outside the interface',
    );
    expect(warn.mock.calls[0]![0]).toContain('sid-warn-none');
  });

  test('один раз на модель', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const Notes = notes('sid-warn-once', () => ({
      $title: createStore(''),
      $pinned: createStore(false),
      $hidden: createStore(0),
    }));

    await hydrate(Notes);
    await hydrate(Notes);

    expect(warn).toHaveBeenCalledTimes(1);
  });

  test('без гидрации молчит: обычное приложение в браузере', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const Notes = notes('sid-warn-spa', () => ({
      $title: createStore(''),
      $pinned: createStore(false),
      $hidden: createStore(0),
    }));
    const scope = fork();

    await allSettled(Notes.create, { scope, params: 'a' });
    await allSettled(Notes.events.pin, { scope, params: { id: 'a' } });

    expect(warn).not.toHaveBeenCalled();
  });

  test('сторы с sid — от плагина или руками — сериализуются, предупреждения нет', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const Notes = notes('sid-warn-sids', () => ({
      $title: createStore('', { sid: 'title' }),
      $pinned: createStore(false, { sid: 'pinned' }),
      $hidden: createStore(0, { sid: 'hidden' }),
    }));

    const client = await hydrate(Notes);

    expect(warn).not.toHaveBeenCalled();
    expect(client.getState(Notes.$instances).a).toEqual({
      title: 'Hi',
      pinned: true,
      caps: 'HI',
    });
  });

  test("модель с serialize: 'ignore' и production не проверяются", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const Ignored = notes(
      'sid-warn-ignored',
      () => ({
        $title: createStore(''),
        $pinned: createStore(false),
        $hidden: createStore(0),
      }),
      { serialize: 'ignore' },
    );

    await hydrate(Ignored);

    vi.stubEnv('NODE_ENV', 'production');

    const Production = notes('sid-warn-production', () => ({
      $title: createStore(''),
      $pinned: createStore(false),
      $hidden: createStore(0),
    }));

    await hydrate(Production);

    expect(warn).not.toHaveBeenCalled();
  });
});
