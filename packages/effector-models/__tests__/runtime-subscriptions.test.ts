import {
  allSettled,
  clearNode,
  createEffect,
  createEvent,
  createNode,
  createStore,
  fork,
  sample,
  withRegion,
  type Scope,
} from 'effector';
import { expect, test } from 'vitest';
import { model, type Context } from '../lib';
import { collect } from './collect';

// Run the same wiring under a plain Effector region and in an instance.
async function install(scope: Scope, instance: boolean, connect: () => void) {
  if (!instance) return withRegion(createNode(), connect);
  const Rows = model(() => {
    connect();
    return {};
  });
  await allSettled(Rows.instances.create, { scope, params: { id: 'row' } });
}

test.each(['separate', 'same'] as const)(
  'region cleanup matches Effector when the source and first target are %s stores',
  async kind => {
    async function run(instance: boolean) {
      const scope = fork();
      const region = createNode();
      const $first = withRegion(region, () => createStore(2));
      const $source = kind === 'same' ? $first : createStore(2);
      const tick = createEvent();
      const calls: number[] = [];
      const saveFx = createEffect((n: number) => {
        calls.push(n);
      });
      await install(scope, instance, () => {
        sample({
          clock: tick,
          source: $source,
          fn: n => n + 1,
          target: [$first, saveFx],
        });
      });
      await allSettled(tick, { scope });
      clearNode(region, { deep: true });
      await allSettled(tick, { scope });
      return calls;
    }
    const native = await run(false);
    expect(native).toEqual(kind === 'same' ? [3] : [3, 3]);
    expect(await run(true)).toEqual(native);
  },
);

test('a shared store can unsubscribe from an instance event after await', async () => {
  const tick = createEvent();
  const $count = createStore(0);
  const Rows = model(() => {
    const local = sample({ clock: tick });
    $count.on(local, n => n + 1);
    const stopFx = createEffect(async () => {
      await Promise.resolve();
      $count.off(local);
    });
    return { stopFx };
  });
  const a = fork(),
    b = fork();
  for (const scope of [a, b]) {
    await allSettled(Rows.instances.create, { scope, params: { id: 'row' } });
    await allSettled(tick, { scope });
  }
  await allSettled(Rows.instances.at('row').stopFx, { scope: a });
  for (const scope of [a, b]) await allSettled(tick, { scope });
  expect([a.getState($count), b.getState($count)]).toEqual([1, 2]);
});

test.each(['single', 'multiple'])(
  'clearing a target stops the source cache with %s targets',
  async kind => {
    async function run(instance: boolean) {
      const scope = fork();
      const source = createEvent<object>();
      const tick = createEvent();
      const first = createEvent<object>();
      const second = createEvent<object>();
      await install(scope, instance, () => {
        if (kind === 'single') sample({ clock: tick, source, target: first });
        else sample({ clock: tick, source, target: [first, second] });
      });
      clearNode(first);
      async function publish() {
        const payload = {};
        await allSettled(source, { scope, params: payload });
        return new WeakRef(payload);
      }
      const ref = await publish();
      await collect();
      // Keep the scope and both clocks live through the GC check.
      const retained = !!ref.deref();
      await allSettled(tick, { scope });
      await allSettled(source, { scope, params: {} });
      return retained;
    }
    const native = await run(false);
    expect(native).toBe(false);
    expect(await run(true)).toBe(native);
  },
);

test('deleting a parent releases a late child projection even if it was cleared first', async () => {
  const scope = fork();
  const children = () =>
    model(({ created }: Context<object>) => ({
      data: createStore<object | null>(null).on(created, (_, data) => data),
    }));
  let child: ReturnType<typeof children> | undefined;
  const Parent = model(() => {
    const Child = children();
    child = Child;
    return { Child };
  });
  async function cycle() {
    await allSettled(Parent.instances.create, { scope, params: { id: 'p' } });
    const payload = { n: 123 };
    await allSettled(child!.instances.create, {
      scope,
      params: { id: 'c', payload },
    });
    const $items = child!.instances.$items;
    expect(scope.getState($items)).toEqual([{ data: payload }]);
    clearNode($items);
    await allSettled(Parent.instances.delete, { scope, params: 'p' });
    child = undefined;
    return new WeakRef(payload);
  }
  const ref = await cycle();
  await collect();
  expect(ref.deref()).toBeUndefined();
  expect(scope.getState(Parent.instances.$ids)).toEqual([]);
});

test('shared sources and targets release abandoned forks and keep live forks subscribed', async () => {
  const tick = createEvent();
  const source = createEvent<number>();
  const first = createEvent<number>();
  const second = createEvent<number>();
  const $last = createStore(0).on(second, (_, n) => n);
  const Rows = model(() => {
    sample({ clock: tick, source, target: [first, second] });
    return {};
  });
  async function open() {
    const scope = fork();
    await allSettled(Rows.instances.create, { scope, params: { id: 'row' } });
    return scope;
  }
  const live = await open();
  const abandoned = new WeakRef(await open());
  await collect();
  expect(abandoned.deref()).toBeUndefined();
  await allSettled(source, { scope: live, params: 42 });
  await allSettled(tick, { scope: live });
  expect(live.getState($last)).toBe(42);
});
