import {
  combine,
  createEvent,
  createStore,
  fork,
  sample,
  scopeBind,
  serialize,
} from 'effector';
import { expect, test } from 'vitest';
import { model, type Context } from '../lib';

async function collect() {
  const { gc } = globalThis as { gc?: () => void };
  if (!gc) throw Error('Run with --expose-gc');
  for (let i = 0; i < 10; i++) {
    await new Promise(resolve => setTimeout(resolve, 5));
    gc();
  }
}

test('repeated disposal frees local data while preserving neighbouring state', async () => {
  const ping = createEvent();
  const outside = createEvent<number>();
  const $shared = createStore(0, { sid: 'shared' }).on(outside, (_, v) => v);
  const Rows = model(({ created }: Context<object>) => {
    const $data = createStore<object | null>(null, { sid: 'data' }).on(
      created,
      (_, v) => v,
    );
    const $view = combine({ data: $data, n: $shared });
    const received = sample({ clock: ping, source: $view });
    return { view: $view, received };
  });
  const binding = Rows.instances.at('cycle');
  void binding.received;
  const scope = fork();
  const create = scopeBind(Rows.instances.create, { scope });
  const remove = scopeBind(Rows.instances.delete, { scope });
  const pulse = scopeBind(ping, { scope });
  const kept = { name: 'keep' };
  create({ id: 'live', payload: kept });
  scopeBind(outside, { scope })(3);
  const cycle = () => {
    const payload = { n: 123 };
    create({ id: 'cycle', payload });
    pulse();
    remove('cycle');
    return new WeakRef(payload);
  };
  const refs = Array.from({ length: 64 }, cycle);
  await collect();
  expect(refs.filter(ref => ref.deref())).toHaveLength(0);
  expect(scope.getState(Rows.instances.$state)).toEqual({
    live: { view: { data: kept, n: 3 } },
  });
  expect(serialize(scope)).toEqual({ shared: 3 });
});

test('external clocks do not retain abandoned scopes', async () => {
  const tick = createEvent();
  const Rows = model(() => ({ $n: createStore(0).on(tick, n => n + 1) }));
  const open = () => {
    const scope = fork();
    scopeBind(Rows.instances.create, { scope })({ id: 'row' });
    return new WeakRef(scope);
  };
  const ref = open();
  await collect();
  expect(ref.deref()).toBeUndefined();
  tick();
  expect(Rows.instances.$ids.getState()).toEqual([]);
});

test('a persisted child releases its payload on parent deletion', async () => {
  const tick = createEvent();
  const Groups = model(
    ({ created }: Context<object>) => {
      const Items = model(({ created }: Context<object>) => {
        const $data = createStore<object | null>(null).on(created, (_, v) => v);
        return { data: $data, n: createStore(0).on(tick, n => n + 1) };
      });
      sample({
        clock: created,
        fn: payload => ({ id: 'i', payload }),
        target: Items.instances.create,
      });
      return { Items };
    },
    { name: 'groups' },
  );
  const scope = fork();
  const items = Groups.instances.at('g').Items;
  const cycle = () => {
    const payload = { n: 123 };
    scopeBind(Groups.instances.create, { scope })({ id: 'g', payload });
    scopeBind(tick, { scope })();
    expect(scope.getState(items.instances.$state).i?.n).toBe(1);
    scopeBind(Groups.instances.delete, { scope })('g');
    return new WeakRef(payload);
  };
  const refs = Array.from({ length: 10 }, cycle);
  await collect();
  expect(refs.filter(ref => ref.deref())).toHaveLength(0);
  expect(serialize(scope)).toEqual({ groups: { ids: [], instances: {} } });
});
