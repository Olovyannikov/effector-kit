import {
  allSettled,
  clearNode,
  createEffect,
  createEvent,
  createNode,
  createStore,
  fork,
  is,
  merge,
  sample,
  scopeBind,
  serialize,
  split,
  step,
  withRegion,
  type UnitTargetable,
} from 'effector';
import { expect, test } from 'vitest';
import { model, type Context } from '../../lib';

test('subscribes before the first instance, even from a shorter lived region', async () => {
  let builds = 0;
  const Rows = model(({ created }: Context<number>) => {
    builds++;
    const add = createEvent<number>();
    const $n = createStore(0)
      .on(created, (_, v) => v)
      .on(add, (n, v) => n + v);
    return { add, $n, added: add.map(v => v) };
  });
  const a = Rows.instances.at('a');
  const foreign = createNode();
  const added = withRegion(foreign, () => a.outputs.added);
  clearNode(foreign, { deep: true });
  expect(builds).toBe(0);
  const scope = fork();
  const $log = createStore<number[]>([]).on(added, (log, v) => [...log, v]);
  const wrongTarget = createEvent<number>();
  expect(() =>
    sample({ clock: wrongTarget, target: added as typeof wrongTarget }),
  ).toThrow(/target/);
  await allSettled(a.add, { scope, params: 10 });
  expect(scope.getState(a.instance.$state)).toBeNull();
  await allSettled(Rows.instances.create, {
    scope,
    params: [
      { id: 'a', payload: 1 },
      { id: 'a', payload: 2 },
      { id: 'b', payload: 3 },
    ],
  });
  expect(builds).toBe(2);
  expect(is.targetable(added)).toBe(false);
  expect(added).toBe(a.outputs.added);
  await allSettled(wrongTarget, { scope, params: 20 });
  await allSettled(a.add, { scope, params: 5 });
  const previous = scope.getState(Rows.instances.$state).a;
  await allSettled(Rows.add, { scope, params: { id: 'b', payload: 1 } });
  expect(scope.getState(Rows.instances.$state).a).toBe(previous);
  await allSettled(Rows.add, { scope, params: { id: ['a', 'b'], payload: 2 } });
  expect(scope.getState(Rows.instances.$state)).toEqual({
    a: { $n: 8 },
    b: { $n: 6 },
  });
  expect(scope.getState($log)).toEqual([5, 2]);
});

test('one publication per batch, every output, and deletion uses the old selection', async () => {
  const Rows = model(({ created, deleted }: Context<string>) => {
    const $v = createStore('')
      .on(created, (_, v) => v)
      .on(deleted, v => v + '!');
    return { $v, ready: created.map(v => v), bye: deleted.map(() => 'bye') };
  });
  const { create, created, deleted, $ids, $state } = Rows.instances;
  const selected = Rows.instances.at($ids.map(ids => ids[0] ?? null));
  const log: string[] = [];
  const logFx = createEffect((v: string) => {
    log.push(v);
  });
  sample({
    clock: $state,
    fn: state => Object.keys(state).join(','),
    target: logFx,
  });
  sample({
    clock: created,
    source: $ids,
    fn: (ids, { id }) => 'create ' + id + ids.length,
    target: logFx,
  });
  sample({
    clock: Rows.outputs.ready,
    fn: ({ payload }) => payload,
    target: logFx,
  });
  sample({ clock: selected.outputs.bye, target: logFx });
  sample({
    clock: selected.instance.deleted,
    fn: state => state.$v,
    target: logFx,
  });
  sample({ clock: deleted, fn: v => 'delete ' + v.id, target: logFx });
  const scope = fork();
  await allSettled(create, {
    scope,
    params: [
      { id: 'a', payload: 'A' },
      { id: 'b', payload: 'B' },
    ],
  });
  expect(log).toEqual(['a,b', 'create a2', 'A', 'create b2', 'B']);
  await allSettled(Rows.instances.delete, { scope, params: 'a' });
  expect(log.slice(5)).toEqual(['b', 'bye', 'A!', 'delete a']);
  expect(scope.getState(selected.instance.$state)).toEqual({ $v: 'B' });
});

test('an external clock reaches only the owning fork, survives disposal, and keeps its SID', async () => {
  const ping = createEvent();
  const $shared = createStore(0, { sid: 'shared' }).on(ping, n => n + 1);
  const hits: string[] = [];
  const Rows = model(({ id }) => {
    const hitFx = createEffect(() => {
      hits.push(id);
    });
    sample({ clock: ping, target: hitFx });
    const $n = createStore(0, { sid: 'counter' }).on(ping, n => n + 1);
    return { $n };
  });
  const a = fork(),
    b = fork(),
    empty = fork();
  for (const scope of [a, b])
    await allSettled(Rows.instances.create, { scope, params: { id: 'same' } });
  await allSettled(ping, { scope: empty });
  expect(hits).toEqual([]);
  await allSettled(ping, { scope: a });
  expect(hits).toEqual(['same']);
  expect(a.getState(Rows.instances.$state)).toEqual({ same: { $n: 1 } });
  expect(b.getState(Rows.instances.$state)).toEqual({ same: { $n: 0 } });
  expect(serialize(a)).toEqual({ shared: 1 });
  await allSettled(Rows.instances.delete, { scope: a, params: 'same' });
  await allSettled(ping, { scope: b });
  await allSettled(ping, { scope: a });
  expect(b.getState(Rows.instances.$state)).toEqual({ same: { $n: 1 } });
  expect(a.getState($shared)).toBe(2);
  expect(hits).toEqual(['same', 'same']);
});

test('retries the whole batch after a failed description and recreates from deleted', () => {
  let fail = true;
  const Rows = model(({ id }) => {
    if (id === 'b' && fail) throw Error('failed');
    const inc = createEvent();
    return { inc, $n: createStore(0).on(inc, n => n + 1) };
  });
  const { create, createFailed, deleted, $ids, $state } = Rows.instances;
  const scope = fork();
  const failures: string[] = [];
  createFailed.watch(v => failures.push(v.id));
  const batch = [{ id: 'a' }, { id: 'b' }];
  scopeBind(create, { scope })(batch);
  expect(scope.getState($ids)).toEqual([]);
  expect(failures).toEqual(['b']);
  fail = false;
  scopeBind(create, { scope })(batch);
  sample({ clock: deleted, fn: ({ id }) => ({ id }), target: create });
  sample({ clock: deleted, fn: ({ id }) => ({ id }), target: Rows.inc });
  scopeBind(Rows.instances.delete, { scope })('a');
  expect(scope.getState($ids)).toEqual(['b', 'a']);
  expect(scope.getState($state).a).toEqual({ $n: 1 });
});

test('command attempts are separate from delivery and multiple outputs keep their order', () => {
  const Rows = model(() => {
    const inc = createEvent<number>();
    const $n = createStore(0).on(inc, (n, v) => n + v);
    const first = inc.map(() => 1);
    const second = inc.map(() => 2);
    return { inc, first, second, $n };
  });
  const calls: string[] = [];
  const logFx = createEffect((v: string) => {
    calls.push(v);
  });
  sample({
    clock: Rows.outputs.first,
    source: Rows.instances.$state,
    fn: (rows, v) => v.id + v.payload + rows[v.id]?.$n,
    target: logFx,
  });
  sample({
    clock: Rows.outputs.second,
    source: Rows.instances.$state,
    fn: (rows, v) => v.id + v.payload + rows[v.id]?.$n,
    target: logFx,
  });
  let attempts = 0;
  Rows.inc.watch(() => {
    attempts++;
  });
  Rows.inc({ id: 'missing', payload: 1 });
  Rows.instances.create([{ id: 'a' }, { id: 'b' }]);
  Rows.inc([
    { id: 'a', payload: 3 },
    { id: 'b', payload: 4 },
  ]);
  expect(attempts).toBe(2);
  expect(calls).toEqual(['a13', 'a23', 'b14', 'b24']);
  Rows.instances.delete(['a', 'b']);
});

test('same id in the global graph and a fork has independent state', () => {
  const tick = createEvent();
  const Rows = model(() => ({ $n: createStore(0).on(tick, n => n + 1) }));
  const { create, $state } = Rows.instances;
  create({ id: 'same' });
  tick();
  const scope = fork();
  expect(scope.getState($state)).toEqual({});
  scopeBind(create, { scope })({ id: 'same' });
  tick();
  expect(scope.getState($state)).toEqual({ same: { $n: 0 } });
  scopeBind(tick, { scope })();
  expect($state.getState()).toEqual({ same: { $n: 2 } });
  expect(scope.getState($state)).toEqual({ same: { $n: 1 } });
  Rows.instances.delete('same');
});

test('invalid exports fail creation without breaking the external unit', async () => {
  const outside = createEvent();
  const $n = createStore(0).on(outside, n => n + 1);
  const Rows = model(() => ({ outside }));
  const scope = fork();
  const errors: unknown[] = [];
  Rows.instances.createFailed.watch(({ error }) => errors.push(error));
  await allSettled(Rows.instances.create, { scope, params: { id: 'a' } });
  expect(errors).toHaveLength(1);
  await allSettled(outside, { scope });
  expect(scope.getState($n)).toBe(1);
});

test('an external clock triggered by public created updates the published state', () => {
  const tick = createEvent();
  const Rows = model(() => ({ $n: createStore(0).on(tick, n => n + 1) }));
  sample({ clock: Rows.instances.created, fn: () => undefined, target: tick });
  Rows.instances.create({ id: 'a' });
  expect(Rows.instances.$state.getState().a).toEqual({ $n: 1 });
  Rows.instances.delete('a');
});

test('a shared store can unsubscribe from an instance event', () => {
  const $count = createStore(0);
  const Rows = model(() => {
    const click = createEvent();
    const disconnect = createEvent();
    $count.on(click, n => n + 1);
    const disconnectFx = createEffect(() => {
      $count.off(click);
    });
    sample({ clock: disconnect, target: disconnectFx });
    return { click, disconnect };
  });
  const scope = fork();
  scopeBind(Rows.instances.create, { scope })([{ id: 'a' }, { id: 'b' }]);
  const a = Rows.instances.at('a');
  const click = scopeBind(a.click, { scope });
  click();
  expect(scope.getState($count)).toBe(1);
  scopeBind(a.disconnect, { scope })();
  click();
  expect(scope.getState($count)).toBe(1);
  scopeBind(Rows.instances.at('b').click, { scope })();
  expect(scope.getState($count)).toBe(2);
});

test('unbatched samples preserve declaration order across a model boundary', () => {
  const tick = createEvent();
  const record = createEvent<string>();
  const $log = createStore<string[]>([]).on(record, (log, value) => [
    ...log,
    value,
  ]);
  function subscribe(value: string) {
    sample({ clock: tick, fn: () => value, target: record, batch: false });
  }
  const Rows = model(({ id }) => {
    subscribe(id);
    return {};
  });
  const scope = fork();
  const create = scopeBind(Rows.instances.create, { scope });
  const other = fork();
  create({ id: 'a' });
  scopeBind(Rows.instances.create, { scope: other })({ id: 'x' });
  subscribe('outside');
  create({ id: 'b' });
  scopeBind(Rows.instances.create, { scope: other })({ id: 'y' });
  scopeBind(tick, { scope })();
  expect(scope.getState($log)).toEqual(['a', 'outside', 'b']);
  scopeBind(Rows.instances.delete, { scope })('a');
  create({ id: 'c' });
  scopeBind(tick, { scope })();
  scopeBind(tick, { scope: other })();
  expect(scope.getState($log).slice(3)).toEqual(['outside', 'b', 'c']);
  expect(other.getState($log)).toEqual(['x', 'outside', 'y']);
});

test('clearing a shared clock region disconnects scoped reducers', () => {
  const region = createNode();
  const tick = withRegion(region, () => createEvent());
  const Rows = model(() => ({ count: createStore(0).on(tick, n => n + 1) }));
  const scope = fork();
  scopeBind(Rows.instances.create, { scope })({ id: 'a' });
  const pulse = scopeBind(tick, { scope });
  pulse();
  clearNode(region, { deep: true });
  pulse();
  expect(scope.getState(Rows.instances.$state).a?.count).toBe(1);
});

test('a local sample keeps the application reducer and follows the instance lifetime', () => {
  const tick = createEvent();
  const $count = createStore(0).on(tick, n => n + 10);
  const Rows = model(() => {
    const incremented = sample({ clock: tick });
    $count.on(incremented, n => n + 1);
    return {};
  });
  const a = fork();
  const b = fork();
  const pulse = scopeBind(tick, { scope: a });
  scopeBind(Rows.instances.create, { scope: a })([{ id: 'a' }, { id: 'b' }]);
  pulse();
  expect(a.getState($count)).toBe(12);
  scopeBind(Rows.instances.delete, { scope: a })('a');
  pulse();
  expect(a.getState($count)).toBe(23);
  scopeBind(Rows.instances.delete, { scope: a })('b');
  pulse();
  expect(a.getState($count)).toBe(33);
  scopeBind(tick, { scope: b })();
  expect(b.getState($count)).toBe(10);
});

test('registering a reducer in another fork cannot disconnect the first fork', () => {
  const tick = createEvent();
  const $count = createStore(0);
  const Rows = model(() => {
    $count.on(tick, n => n + 1);
    return {};
  });
  const a = fork();
  const b = fork();
  const pulse = scopeBind(tick, { scope: a });
  scopeBind(Rows.instances.create, { scope: a })({ id: 'same' });
  pulse();
  scopeBind(Rows.instances.create, { scope: b })({ id: 'same' });
  pulse();
  expect(a.getState($count)).toBe(2);
  scopeBind(tick, { scope: b })();
  expect(b.getState($count)).toBe(1);
  scopeBind(Rows.instances.delete, { scope: b })('same');
  pulse();
  expect(a.getState($count)).toBe(3);
});

test('clearing an external source stops a sample inside an instance', () => {
  const $source = createStore(1);
  const received = createEvent<number>();
  const $sum = createStore(0).on(received, (sum, n) => sum + n);
  const Rows = model(() => {
    const read = createEvent();
    sample({ clock: read, source: $source, target: received });
    return { read };
  });
  const scope = fork();
  scopeBind(Rows.instances.create, { scope })({ id: 'a' });
  const read = scopeBind(Rows.instances.at('a').read, { scope });
  read();
  clearNode($source);
  read();
  expect(scope.getState($sum)).toBe(1);
});

test.each(['event', 'effect'] as const)(
  'clearing a shared %s source stops delivery of its last value',
  async kind => {
    const source: UnitTargetable<number> =
      kind === 'event' ? createEvent<number>() : createEffect((n: number) => n);
    const received = createEvent<number>();
    const $sum = createStore(0).on(received, (sum, n) => sum + n);
    const Rows = model(() => {
      const read = createEvent();
      sample({ clock: read, source, target: received });
      return { read };
    });
    const scope = fork();
    scopeBind(Rows.instances.create, { scope })({ id: 'a' });
    const read = scopeBind(Rows.instances.at('a').read, { scope });
    await allSettled(source, { scope, params: 7 });
    read();
    expect(scope.getState($sum)).toBe(7);
    clearNode(source);
    read();
    expect(scope.getState($sum)).toBe(7);
  },
);

test('clearing one external target disconnects the entire sample', () => {
  const tick = createEvent();
  const first = createEvent();
  const second = createEvent();
  const $count = createStore(0).on(second, n => n + 1);
  const Rows = model(() => {
    sample({ clock: tick, target: [first, second] });
    return {};
  });
  const scope = fork();
  scopeBind(Rows.instances.create, { scope })({ id: 'a' });
  const pulse = scopeBind(tick, { scope });
  pulse();
  expect(scope.getState($count)).toBe(1);
  clearNode(first);
  pulse();
  expect(scope.getState($count)).toBe(1);
});

test.each(['sample', 'split'] as const)(
  'clearing an external %s target keeps subsequent allSettled calls usable',
  async op => {
    const region = createNode();
    const workFx = withRegion(region, () => createEffect(() => 1));
    const tick = createEvent();
    const next = createEvent();
    const $count = createStore(0)
      .on(workFx.done, n => n + 1)
      .on(next, n => n + 1);
    const Rows = model(() => {
      if (op === 'sample') sample({ clock: tick, target: workFx });
      else split({ source: tick, match: () => 'run', cases: { run: workFx } });
      return {};
    });
    const scope = fork();
    await allSettled(Rows.instances.create, { scope, params: { id: 'a' } });
    await allSettled(tick, { scope });
    expect(scope.getState($count)).toBe(1);
    clearNode(region, { deep: true });
    await allSettled(tick, { scope });
    await allSettled(next, { scope });
    expect(scope.getState($count)).toBe(2);
  },
);

test('clearing an effect while a sample is batched keeps the fork usable', async () => {
  const tick = createEvent();
  const workFx = createEffect(() => 1);
  const next = createEvent();
  const $count = createStore(0).on(next, n => n + 1);
  const Rows = model(() => {
    sample({ clock: tick, target: workFx });
    return {};
  });
  const scope = fork();
  await allSettled(Rows.instances.create, { scope, params: { id: 'a' } });
  // This sibling runs after sample reads the clock but before it resumes.
  createNode({
    parent: [tick],
    node: [step.compute({ fn: () => clearNode(workFx) })],
  });
  await allSettled(tick, { scope });
  await allSettled(next, { scope });
  expect(scope.getState($count)).toBe(1);
});

test.each(['array', 'merge'] as const)(
  'a shared %s link survives region cleanup but stops on direct clock cleanup',
  async kind => {
    const region = createNode();
    const removed = withRegion(region, () => createEvent());
    const first = createEvent();
    const second = createEvent();
    const received = createEvent();
    const $count = createStore(0).on(received, n => n + 1);
    const Rows = model(() => {
      const clocks = [removed, first, second];
      if (kind === 'array') sample({ clock: clocks, target: received });
      else sample({ clock: merge(clocks), target: received });
      return {};
    });
    const scope = fork();
    await allSettled(Rows.instances.create, { scope, params: { id: 'a' } });
    await allSettled(second, { scope });
    expect(scope.getState($count)).toBe(1);
    clearNode(region, { deep: true });
    await allSettled(second, { scope });
    expect(scope.getState($count)).toBe(2);
    clearNode(first);
    await allSettled(second, { scope });
    expect(scope.getState($count)).toBe(2);
  },
);

test('a queued sample with an explicit source stops if its clock is cleared', async () => {
  const tick = createEvent();
  const $source = createStore(1);
  const received = createEvent<number>();
  const $count = createStore(0).on(received, n => n + 1);
  const Rows = model(() => {
    sample({ clock: tick, source: $source, target: received });
    return {};
  });
  const scope = fork();
  await allSettled(Rows.instances.create, { scope, params: { id: 'a' } });
  await allSettled(tick, { scope });
  createNode({
    parent: [tick],
    node: [step.compute({ fn: () => clearNode(tick) })],
  });
  await allSettled(tick, { scope });
  expect(scope.getState($count)).toBe(1);
});

test('clearing one target region during a batch preserves the other sample targets', async () => {
  const region = createNode();
  const workFx = withRegion(region, () => createEffect((n: number) => n));
  const tick = createEvent();
  const source = createEvent<number>();
  const received = createEvent<number>();
  const $log = createStore<number[]>([]).on(received, (log, n) => [...log, n]);
  const Rows = model(() => {
    sample({ clock: tick, source, target: [workFx, received] });
    return {};
  });
  const scope = fork();
  await allSettled(Rows.instances.create, { scope, params: { id: 'a' } });
  createNode({
    parent: [tick],
    node: [step.compute({ fn: () => clearNode(region, { deep: true }) })],
  });
  for (const params of [1, 2]) {
    await allSettled(source, { scope, params });
    await allSettled(tick, { scope });
  }
  expect(scope.getState($log)).toEqual([1, 2]);
});
