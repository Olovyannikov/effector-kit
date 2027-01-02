import {
  allSettled,
  attach,
  clearNode,
  combine,
  createEffect,
  createEvent,
  createNode,
  createStore,
  fork,
  merge,
  sample,
  split,
  withRegion,
  type Scope,
} from 'effector';
import { expect, test } from 'vitest';
import { model, type Context } from '../../lib';
import { collect } from '../collect';

type Mode = 'region' | 'instance';

// Run the same wiring under a plain Effector region and in an instance.
async function install(scope: Scope, mode: Mode, connect: () => void) {
  if (mode === 'region') return withRegion(createNode(), connect);
  const Rows = model(() => {
    connect();
    return {};
  });
  await allSettled(Rows.instances.create, { scope, params: { id: 'row' } });
}

test.each(['separate', 'same'] as const)(
  'region cleanup matches Effector when the source and first target are %s stores',
  async kind => {
    async function run(mode: Mode) {
      const scope = fork();
      const region = createNode();
      const $first = withRegion(region, () => createStore(2));
      const $source = kind === 'same' ? $first : createStore(2);
      const tick = createEvent();
      const calls: number[] = [];
      const saveFx = createEffect((n: number) => {
        calls.push(n);
      });
      await install(scope, mode, () => {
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
    const native = await run('region');
    expect(native).toEqual(kind === 'same' ? [3] : [3, 3]);
    expect(await run('instance')).toEqual(native);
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
    async function run(mode: Mode) {
      const scope = fork();
      const source = createEvent<object>();
      const tick = createEvent();
      const first = createEvent<object>();
      const second = createEvent<object>();
      await install(scope, mode, () => {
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
    const native = await run('region');
    expect(native).toBe(false);
    expect(await run('instance')).toBe(native);
  },
);

test('clearing a shared source keeps the instance effect callable', async () => {
  const $source = createStore(7);
  const calls: number[] = [];
  const Rows = model(() => ({
    readFx: attach({
      source: $source,
      effect: value => {
        calls.push(value);
      },
    }),
  }));
  const scope = fork({ values: [[$source, 42]] });
  await allSettled(Rows.instances.create, { scope, params: { id: 'row' } });
  clearNode($source);
  await allSettled(Rows.instances.at('row').readFx, { scope });
  await allSettled(Rows.instances.delete, { scope, params: 'row' });
  expect(calls).toEqual([42]);
  expect(scope.getState(Rows.instances.$ids)).toEqual([]);
});

test('clearing a shared input preserves derived fields and live combine inputs', async () => {
  const $source = createStore(7);
  const Rows = model(() => {
    const tick = createEvent();
    const $count = createStore(0).on(tick, n => n + 1);
    return {
      tick,
      count: $count,
      doubled: $source.map(n => n * 2),
      total: combine($source, $count, (value, n) => value + n),
    };
  });
  const scope = fork();
  const row = Rows.instances.at('row');
  await allSettled(Rows.instances.create, { scope, params: { id: 'row' } });
  clearNode($source);
  await allSettled(row.tick, { scope });
  expect(scope.getState(row.instance.$state)).toEqual({
    count: 1,
    doubled: 14,
    total: 8,
  });
});

test.each(['single', 'multiple'])(
  'recreating a row rejects an already cleared effect (%s)',
  async kind => {
    const tick = createEvent<number>();
    const source = createEvent<number>();
    const calls: number[] = [];
    const workFx = createEffect((n: number) => {
      calls.push(n);
    });
    const received = createEvent<number>();
    const $last = createStore(0).on(received, (_, n) => n);
    const Rows = model(() => {
      if (kind === 'single') sample({ clock: tick, target: workFx });
      else sample({ clock: tick, source, target: [workFx, received] });
      return {};
    });
    const scope = fork();
    const create = () =>
      allSettled(Rows.instances.create, { scope, params: { id: 'row' } });
    await create();
    await allSettled(source, { scope, params: 1 });
    await allSettled(tick, { scope, params: 1 });
    const $failures = createStore(0).on(
      Rows.instances.createFailed,
      n => n + 1,
    );
    clearNode(workFx);
    await allSettled(Rows.instances.delete, { scope, params: 'row' });
    await create();
    expect(scope.getState($failures)).toBe(1);
    await allSettled(source, { scope, params: 2 });
    await allSettled(tick, { scope, params: 3 });
    await allSettled(Rows.instances.delete, { scope, params: 'row' });
    expect(calls).toEqual([1]);
    expect(scope.getState($last)).toBe(kind === 'multiple' ? 1 : 0);
    expect(scope.getState(Rows.instances.$ids)).toEqual([]);
  },
);

test.each(['source', 'clock'])(
  'recreating a split fails if a target was cleared (%s)',
  async mode => {
    const source = createEvent<string>();
    const tick = createEvent();
    const workFx = createEffect((value: string) => value);
    const received = createEvent<string>();
    const $log = createStore<string[]>([]).on(received, (log, value) => [
      ...log,
      value,
    ]);
    const cases = { removed: workFx, both: [workFx, received], __: received };
    const Rows = model(() => {
      const match = (value: string) => value;
      if (mode === 'clock') split({ source, clock: tick, match, cases });
      else split({ source, match, cases });
      return {};
    });
    const scope = fork();
    const create = () =>
      allSettled(Rows.instances.create, { scope, params: { id: 'row' } });
    async function send(params: string) {
      await allSettled(source, { scope, params });
      if (mode === 'clock') await allSettled(tick, { scope });
    }
    await create();
    await send('before');
    const $failures = createStore(0).on(
      Rows.instances.createFailed,
      n => n + 1,
    );
    clearNode(workFx);
    await allSettled(Rows.instances.delete, { scope, params: 'row' });
    await create();
    expect(scope.getState($failures)).toBe(1);
    await send('removed');
    await send('both');
    await send('after');
    expect(scope.getState($log)).toEqual(['before']);
    expect(cases.removed).toBe(workFx);
    expect(cases.both).toEqual([workFx, received]);
  },
);

test.each(['one', 'all'])(
  'recreating a split with %s of its clocks cleared rejects creation',
  async cleared => {
    const first = createEvent();
    const second = createEvent();
    const $source = createStore(1);
    const received = createEvent<number>();
    const $count = createStore(0).on(received, (count, n) => count + n);
    const Rows = model(() => {
      split({
        source: $source,
        clock: [first, second],
        match: () => 'send',
        cases: { send: received },
      });
      return {};
    });
    const scope = fork();
    const create = () =>
      allSettled(Rows.instances.create, { scope, params: { id: 'r' } });
    await create();
    await allSettled(first, { scope });
    expect(scope.getState($count)).toBe(1);
    clearNode(first);
    if (cleared === 'all') clearNode(second);
    await allSettled(Rows.instances.delete, { scope, params: 'r' });
    await create();
    expect(scope.getState(Rows.instances.$ids)).toEqual([]);
    await allSettled(second, { scope });
    expect(scope.getState($count)).toBe(1);
  },
);

test.each(['store', 'shape'])(
  'a cleared split match also used as a target stops delivery (%s)',
  async kind => {
    const source = createEvent<string>();
    const received = createEvent<void>();
    const $count = createStore(0).on(received, n => n + 1);
    const $route = createStore('send');
    const $allowed = createStore(true);
    const Rows = model(() => {
      if (kind === 'store') {
        split({
          source,
          match: $route,
          cases: { send: received, set: $route },
        });
      } else {
        split({
          source: source.map(() => true),
          match: { send: $allowed, set: () => false },
          cases: { send: received, set: $allowed },
        });
      }
      return {};
    });
    const scope = fork();
    const create = () =>
      allSettled(Rows.instances.create, { scope, params: { id: 'r' } });
    await create();
    await allSettled(source, { scope, params: 'before' });
    expect(scope.getState($count)).toBe(1);
    clearNode(kind === 'store' ? $route : $allowed);
    await allSettled(Rows.instances.delete, { scope, params: 'r' });
    await create();
    expect(scope.getState(Rows.instances.$ids)).toEqual([]);
    await allSettled(source, { scope, params: 'after' });
    expect(scope.getState($count)).toBe(1);
  },
);

test('a sample cannot read a source cleared before creation', async () => {
  const $source = createStore(7);
  const received = createEvent<number>();
  const $last = createStore(0).on(received, (_, n) => n);
  const Rows = model(() => {
    const tick = createEvent();
    sample({ clock: tick, source: $source, target: received });
    return { tick };
  });
  const scope = fork();
  clearNode($source);
  await allSettled(Rows.instances.create, { scope, params: { id: 'row' } });
  await allSettled(Rows.instances.at('row').tick, { scope });
  expect(scope.getState($last)).toBe(0);
});

test.each(['array', 'merge'])(
  'a %s clock rejects creation when an input was cleared before creation',
  async kind => {
    const removed = createEvent<number>();
    const live = createEvent<number>();
    const received = createEvent<number>();
    const $log = createStore<number[]>([]).on(received, (log, n) => [
      ...log,
      n,
    ]);
    const scope = fork();
    clearNode(removed);
    await install(scope, 'instance', () => {
      const clocks = [removed, live];
      sample({
        clock: kind === 'array' ? clocks : merge(clocks),
        target: received,
      });
    });
    await allSettled(removed, { scope, params: 1 });
    await allSettled(live, { scope, params: 2 });
    expect(scope.getState($log)).toEqual([]);
  },
);

test('deep cleanup of a shared clock stops at the instance boundary', async () => {
  const tick = createEvent();
  const target = createEvent();
  const $count = createStore(0).on(target, n => n + 1);
  const scope = fork();
  await install(scope, 'instance', () => {
    sample({ clock: tick, target });
  });
  await allSettled(tick, { scope });
  clearNode(tick, { deep: true });
  await allSettled(target, { scope });
  expect(scope.getState($count)).toBe(2);
});

test.each(['items', 'row'])(
  'deleting a parent releases a cleared late child projection (%s)',
  async kind => {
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
      const { instances } = child!;
      const $projection =
        kind === 'items' ? instances.$items : instances.at('c').instance.$state;
      expect(scope.getState<unknown>($projection)).toEqual(
        kind === 'items' ? [{ data: payload }] : { data: payload },
      );
      clearNode($projection);
      await allSettled(Parent.instances.delete, { scope, params: 'p' });
      child = undefined;
      return new WeakRef(payload);
    }
    const ref = await cycle();
    await collect();
    expect(ref.deref()).toBeUndefined();
    expect(scope.getState(Parent.instances.$ids)).toEqual([]);
  },
);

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
