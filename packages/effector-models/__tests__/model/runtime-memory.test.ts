import * as effector from 'effector';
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
  scopeBind,
  serialize,
  withRegion,
  type Node,
} from 'effector';
import { expect, test } from 'vitest';
import { model, spawn, type Context } from '../../lib';
import { collect } from '../collect';

function nodeOf(unit: effector.Unit<unknown>) {
  return (unit as typeof unit & { graphite: Node }).graphite;
}

test.each(['patch', 'updater'])(
  'a reactive selection releases its last %s while the scope stays live',
  async mode => {
    const rows = model({ n: 0 }).instances;
    const $id = createStore('x');
    const selected = rows.filter($id, (_, key, id) => key === id);
    const scope = fork();
    async function update() {
      await allSettled(rows.create, { scope, params: { id: 'x' } });
      const patch = { n: 42 };
      const params = mode === 'patch' ? patch : () => patch;
      await allSettled(selected.update, { scope, params });
      expect(scope.getState(rows.$state).x?.n).toBe(42);
      await allSettled(rows.clear, { scope });
      return new WeakRef(params);
    }
    const ref = await update();
    await collect();
    expect(ref.deref()).toBeUndefined();
    expect(scope.getState(selected.$ids)).toEqual([]);
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    await allSettled(selected.update, { scope, params: { n: 1 } });
    expect(scope.getState(rows.$state)).toEqual({ x: { n: 1 } });
  },
);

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
  void binding.outputs.received;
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

function lateChildBinding() {
  const createChildModel = () =>
    model(({ created }: Context<object>) => ({
      data: createStore<object | null>(null).on(created, (_, value) => value),
    }));
  let child: ReturnType<typeof createChildModel> | undefined;
  const Parent = model(() => {
    const Child = createChildModel();
    child = Child;
    return { Child };
  });
  function takeChild() {
    const result = child!;
    child = undefined;
    return result;
  }
  return { Parent, takeChild };
}

test('deleting a global parent releases late child bindings to a shared selector', async () => {
  const { Parent, takeChild } = lateChildBinding();
  const $id = createStore('c');
  const baseline = nodeOf($id).next.length;
  function cycle() {
    const payload = {};
    Parent.instances.create({ id: 'p' });
    const Child = takeChild();
    Child.instances.create({ id: 'c', payload });
    const binding = Child.instances.at($id);
    expect(binding.instance.$state.getState()?.data).toBe(payload);
    Parent.instances.delete('p');
    return new WeakRef(payload);
  }
  const refs = Array.from({ length: 5 }, cycle);
  await collect();
  expect(refs.filter(ref => ref.deref())).toHaveLength(0);
  expect(nodeOf($id).next).toHaveLength(baseline);
});

test('a late child binding releases abandoned forks and keeps the live selector working', async () => {
  const { Parent, takeChild } = lateChildBinding();
  const select = createEvent<string>();
  const $id = createStore('c').on(select, (_, id) => id);
  const baseline = nodeOf($id).next.length;
  async function open() {
    const scope = fork();
    const payload = {};
    await allSettled(Parent.instances.create, { scope, params: { id: 'p' } });
    const Child = takeChild();
    await allSettled(Child.instances.create, {
      scope,
      params: { id: 'c', payload },
    });
    const $row = Child.instances.at($id).instance.$state;
    expect(scope.getState($row)?.data).toBe(payload);
    return { scope, payload, $row };
  }
  async function abandon() {
    const { scope, payload } = await open();
    return [new WeakRef(scope), new WeakRef(payload)];
  }
  const live = await open();
  const refs = await abandon();
  await collect();
  for (const ref of refs) expect(ref.deref()).toBeUndefined();
  expect(live.$row.getState()).toBeNull();
  expect(fork().getState(live.$row)).toBeNull();
  await allSettled(select, { scope: live.scope, params: 'missing' });
  expect(live.scope.getState(live.$row)).toBeNull();
  await allSettled(select, { scope: live.scope, params: 'c' });
  expect(live.scope.getState(live.$row)?.data).toBe(live.payload);
  await allSettled(Parent.instances.delete, { scope: live.scope, params: 'p' });
  expect(nodeOf($id).next).toHaveLength(baseline);
});

test('a root binding created inside a fork does not retain the fork or its data', async () => {
  const { Parent, takeChild } = lateChildBinding();
  const parent = Parent.instances.at('p');
  const $id = createStore('c');
  async function open() {
    const scope = fork();
    const payload = {};
    await allSettled(Parent.instances.create, { scope, params: { id: 'p' } });
    const Child = takeChild();
    await allSettled(Child.instances.create, {
      scope,
      params: { id: 'c', payload },
    });
    const $row = scopeBind(
      () => parent.instance.models.Child.instances.at($id).instance.$state,
      { scope },
    )();
    expect(scope.getState($row)?.data).toBe(payload);
    return [new WeakRef(scope), new WeakRef(payload)];
  }
  const refs = await open();
  await collect();
  for (const ref of refs) expect(ref.deref()).toBeUndefined();
});

test('a disposed child binding cannot add subscriptions through a lazy descendant', async () => {
  const createChild = () => model(() => ({ Tasks: model(() => ({})) }));
  let child: ReturnType<typeof createChild> | undefined;
  const Parent = model(() => {
    const Child = createChild();
    child = Child;
    return { Child };
  });
  const scope = fork();
  const $id = createStore('task');
  const baseline = nodeOf($id).next.length;
  await allSettled(Parent.instances.create, { scope, params: { id: 'p' } });
  await allSettled(child!.instances.create, { scope, params: { id: 'c' } });
  const binding = child!.instances.at('c');
  await allSettled(Parent.instances.delete, { scope, params: 'p' });
  expect(() => binding.instance.models.Tasks.instances.at($id)).toThrow(
    'Model region has been released',
  );
  expect(nodeOf($id).next).toHaveLength(baseline);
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

test('a nested model does not keep an abandoned SSR scope alive', async () => {
  const Projects = model(
    () => ({
      Tasks: model(() => ({})),
    }),
    { name: 'projects' },
  );
  const render = () => {
    const scope = fork();
    scopeBind(Projects.instances.create, { scope })({ id: 'p' });
    expect(serialize(scope)).toHaveProperty('projects.instances.p');
    return new WeakRef(scope);
  };
  const refs = Array.from({ length: 5 }, render);
  await collect();
  expect(refs.filter(ref => ref.deref())).toHaveLength(0);
});

test('external clocks release abandoned nested bindings and still update a live fork', async () => {
  const tick = createEvent();
  const Projects = model(({ created }) => {
    const Tasks = model(() => ({
      count: createStore(0).on(tick, n => n + 1),
    }));
    const first = Tasks.instances.at(
      Tasks.instances.$ids.map(ids => ids[0] ?? null),
    );
    sample({
      clock: created,
      fn: () => ({ id: 't' }),
      target: Tasks.instances.create,
    });
    return { selected: first.instance.$state, Tasks };
  });
  const open = () => {
    const scope = fork();
    scopeBind(Projects.instances.create, { scope })({ id: 'p' });
    return scope;
  };
  const live = open();
  const ref = new WeakRef(open());
  await collect();
  expect(ref.deref()).toBeUndefined();
  scopeBind(tick, { scope: live })();
  const project = Projects.instances.at('p');
  expect(live.getState(project.instance.$state)).toEqual({
    selected: { count: 1 },
  });
  expect(live.getState(project.instance.models.Tasks.instances.$items)).toEqual(
    [{ count: 1 }],
  );
});

test.each(['direct', 'object', 'combine', 'map'] as const)(
  'abort listeners release fresh and restored forks with source type %s',
  async kind => {
    const tick = createEvent();
    const cancelled = createEvent<Event>();
    const $count = createStore(0).on(cancelled, n => n + 1);
    const Projects = model(
      ({ created, restored, $signal }) => {
        const $ticks = createStore(0).on(tick, n => n + 1);
        const listen = (signal: AbortSignal) => {
          signal.addEventListener('abort', scopeBind(cancelled), {
            once: true,
          });
        };
        const source = { signal: $signal, ticks: $ticks };
        const effect = ({ signal }: { signal: AbortSignal }) => listen(signal);
        const listenFx = {
          direct: () => attach({ source: $signal, effect: listen }),
          object: () => attach({ source, effect }),
          combine: () => attach({ source: combine(source), effect }),
          map: () =>
            attach({ source: $signal.map(signal => ({ signal })), effect }),
        }[kind]();
        sample({ clock: [created, restored], target: listenFx });
        return { ticks: $ticks };
      },
      { name: 'projects' },
    );
    const render = () => {
      const scope = fork();
      scopeBind(Projects.instances.create, { scope })({ id: 'p' });
      const values = JSON.parse(JSON.stringify(serialize(scope)));
      return { values, ref: new WeakRef(scope) };
    };
    const { values, ref } = render();
    const restore = () => {
      const scope = fork({ values });
      scopeBind(Projects.instances.activate, { scope })();
      return scope;
    };
    const abandoned = new WeakRef(restore());
    const live = restore();
    await collect();
    expect(ref.deref()).toBeUndefined();
    expect(abandoned.deref()).toBeUndefined();
    scopeBind(tick, { scope: live })();
    expect(live.getState(Projects.instances.$state).p?.ticks).toBe(1);
    scopeBind(Projects.instances.delete, { scope: live })('p');
    expect(live.getState($count)).toBe(1);
  },
);

test('a child can use a parent signal and a scoped callback with shared units', async () => {
  const tick = createEvent();
  const received = createEvent<string>();
  const cancelled = createEvent<Event>();
  const $log = createStore<string[]>([]).on(received, (log, id) => [
    ...log,
    id,
  ]);
  const $count = createStore(0).on(cancelled, n => n + 1);
  const Projects = model(({ id, created, $signal }) => {
    const $parent = combine({ signal: $signal });
    const Tasks = model(({ created }) => {
      const onAbort = scopeBind(cancelled);
      const listenFx = attach({
        source: { parent: $parent },
        effect: ({ parent }) => {
          parent.signal.addEventListener('abort', onAbort, { once: true });
        },
      });
      sample({ clock: created, target: listenFx });
      sample({ clock: tick, fn: () => id, target: received });
      return {};
    });
    sample({
      clock: created,
      fn: () => ({ id: 't' }),
      target: Tasks.instances.create,
    });
    return { Tasks };
  });
  const open = () => {
    const scope = fork();
    scopeBind(Projects.instances.create, { scope })([{ id: 'a' }, { id: 'b' }]);
    return scope;
  };
  const abandoned = new WeakRef(open());
  const live = open();
  await collect();
  expect(abandoned.deref()).toBeUndefined();
  const pulse = scopeBind(tick, { scope: live });
  pulse();
  scopeBind(Projects.instances.delete, { scope: live })('a');
  pulse();
  expect(live.getState($count)).toBe(1);
  expect(live.getState($log)).toEqual(['a', 'b', 'b']);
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
  const items = Groups.instances.at('g').instance.models.Items;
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

test('manual unsubscription during deletion leaves no stale clock links', () => {
  const tick = createEvent();
  const Rows = model(({ deleted }) => {
    const $count = createStore(0).on(tick, n => n + 1);
    const unsubscribeFx = createEffect(() => {
      $count.off(tick);
    });
    sample({ clock: deleted, target: unsubscribeFx });
    return { count: $count };
  });
  const scope = fork();
  const create = scopeBind(Rows.instances.create, { scope });
  const remove = scopeBind(Rows.instances.delete, { scope });
  const clock = nodeOf(tick);
  const { additionalLinks } = scope as typeof scope & {
    additionalLinks: Record<string, Node[]>;
  };
  const links = () =>
    clock.next.length + (additionalLinks[clock.id]?.length ?? 0);
  create({ id: 'live' });
  const before = links();
  for (let i = 0; i < 32; i++) {
    create({ id: 'temporary' });
    remove('temporary');
  }
  expect(links()).toBe(before);
  scopeBind(tick, { scope })();
  expect(scope.getState(Rows.instances.$state).live?.count).toBe(1);
});

test('a busy shared clock does not keep abandoned forks alive', async () => {
  const tick = createEvent();
  const Rows = model(() => ({ count: createStore(0).on(tick, n => n + 1) }));
  const open = () => {
    const scope = fork();
    scopeBind(Rows.instances.create, { scope })({ id: 'row' });
    return scope;
  };
  const live = open();
  const refs = Array.from({ length: 10 }, () => new WeakRef(open()));
  await collect(scopeBind(tick, { scope: live }));
  expect(refs.filter(ref => ref.deref())).toHaveLength(0);
  expect(live.getState(Rows.instances.$state).row?.count).toBe(10);
});

test('clearing an external clock before deletion releases the sample payload', async () => {
  const scope = fork();
  const sink = createEvent<number>();
  const run = () => {
    const region = createNode();
    const tick = withRegion(region, () => createEvent<object>());
    const Rows = model(() => {
      sample({ clock: tick, fn: () => 1, target: sink });
      return {};
    });
    scopeBind(Rows.instances.create, { scope })({ id: 'row' });
    const data = {};
    scopeBind(tick, { scope })(data);
    clearNode(region, { deep: true });
    scopeBind(Rows.instances.delete, { scope })('row');
    return new WeakRef(data);
  };
  const refs = Array.from({ length: 10 }, run);
  await collect();
  expect(refs.filter(ref => ref.deref())).toHaveLength(0);
});

test.each(['local', 'shared'] as const)(
  'off releases a %s trigger reducer while the instance stays active',
  async kind => {
    const tick = createEvent();
    const $total = createStore(0);
    const refs: WeakRef<object>[] = [];
    function createTrackedReducer() {
      const data = { increment: 1 };
      refs.push(new WeakRef(data));
      return (value: number) => value + data.increment;
    }
    const Rows = model(() => {
      const trigger = kind === 'local' ? sample({ clock: tick }) : tick;
      const stop = createEvent();
      $total.on(trigger, createTrackedReducer());
      const stopFx = createEffect(() => {
        $total.off(trigger);
      });
      sample({ clock: stop, target: stopFx });
      return { stop };
    });
    const live = fork();
    const other = fork();
    for (const scope of [live, other])
      scopeBind(Rows.instances.create, { scope })({ id: 'row' });
    const pulse = scopeBind(tick, { scope: live });
    pulse();
    await allSettled(Rows.instances.at('row').stop, { scope: live });
    await collect();
    expect(refs[0]!.deref()).toBeUndefined();
    expect(refs[1]!.deref()).toBeDefined();
    pulse();
    scopeBind(tick, { scope: other })();
    expect(live.getState(Rows.instances.$ids)).toEqual(['row']);
    expect(live.getState($total)).toBe(1);
    expect(other.getState($total)).toBe(1);
    scopeBind(Rows.instances.delete, { scope: live })('row');
    scopeBind(tick, { scope: other })();
    expect(other.getState($total)).toBe(2);
    if (kind === 'shared') {
      await allSettled(Rows.instances.at('row').stop, { scope: other });
      const clock = nodeOf(tick);
      expect(clock.next).toHaveLength(0);
    }
  },
);

test.each(['sync', 'async'])(
  'off on a local store releases its shared clock before deletion (%s)',
  async mode => {
    const tick = createEvent();
    const clock = nodeOf(tick);
    const Rows = model(() => {
      const $count = createStore(0).on(tick, n => n + 1);
      const stop = createEvent();
      const stopFx = createEffect(async () => {
        if (mode === 'async') await Promise.resolve();
        $count.off(tick);
      });
      sample({ clock: stop, target: stopFx });
      return { count: $count, stop };
    });
    const a = fork();
    const b = fork();
    const row = Rows.instances.at('row');
    for (const scope of [a, b])
      await allSettled(Rows.instances.create, { scope, params: { id: 'row' } });
    await allSettled(row.stop, { scope: a });
    await allSettled(tick, { scope: a });
    await allSettled(tick, { scope: b });
    expect(a.getState(Rows.instances.$state).row?.count).toBe(0);
    expect(b.getState(Rows.instances.$state).row?.count).toBe(1);
    await allSettled(row.stop, { scope: b });
    expect(clock.next).toHaveLength(0);
  },
);

// perform is available starting with Effector 23.5.
const perform =
  'perform' in effector && typeof effector.perform === 'function'
    ? effector.perform
    : undefined;

test.each([
  { op: 'sample', clear: true },
  ...(perform
    ? [
        { op: 'perform', clear: false },
        { op: 'perform', clear: true },
      ]
    : []),
])(
  'deletion releases the last $op payload (clear local clock = $clear)',
  async ({ op, clear }) => {
    const Rows = model(() => {
      const tick = createEvent<object>();
      const received = createEvent<number>();
      if (op === 'perform' && perform)
        perform({
          clock: tick,
          target: received,
          action: (send: (n: number) => void) => send(1),
        });
      else sample({ clock: tick, fn: () => 1, target: received });
      const clearFx = createEffect(() => clearNode(tick));
      return { tick, clearFx };
    });
    const scope = fork();
    const row = Rows.instances.at('row');
    async function cycle() {
      const data = {};
      await allSettled(Rows.instances.create, { scope, params: { id: 'row' } });
      await allSettled(row.tick, { scope, params: data });
      if (clear) await allSettled(row.clearFx, { scope });
      await allSettled(Rows.instances.delete, { scope, params: 'row' });
      return new WeakRef(data);
    }
    const refs = [];
    for (let i = 0; i < 10; i++) refs.push(await cycle());
    await collect();
    expect(refs.filter(ref => ref.deref())).toHaveLength(0);
    expect(scope.getState(Rows.instances.$ids)).toEqual([]);
  },
);

test.each(['array', 'merge'])(
  'clearing one %s clock releases the other clock subscriptions in every fork',
  async kind => {
    const a = createEvent();
    const b = createEvent();
    const clock = nodeOf(b);
    const received = createEvent();
    const Rows = model(() => {
      if (kind === 'array') sample({ clock: [a, b], target: received });
      else sample({ clock: merge([a, b]), target: received });
      return {};
    });
    const scopes = [fork(), fork()];
    for (const scope of scopes)
      await allSettled(Rows.instances.create, {
        scope,
        params: [{ id: 'a' }, { id: 'b' }],
      });
    expect(clock.next.length).toBeGreaterThan(0);
    clearNode(a);
    expect(clock.next).toHaveLength(0);
    expect(clock.family.links).toHaveLength(0);
    for (const scope of scopes)
      await allSettled(Rows.instances.delete, { scope, params: ['a', 'b'] });
  },
);

test('clearing a local clock disconnects the shared clock only for its instance', async () => {
  const tick = createEvent();
  const received = createEvent();
  const $count = createStore(0).on(received, n => n + 1);
  const Rows = model(() => {
    const local = createEvent();
    sample({ clock: [local, tick], target: received });
    const clearFx = createEffect(() => clearNode(local));
    return { clearFx };
  });
  const scope = fork();
  await allSettled(Rows.instances.create, {
    scope,
    params: [{ id: 'a' }, { id: 'b' }],
  });
  await allSettled(Rows.instances.at('a').clearFx, { scope });
  await allSettled(tick, { scope });
  expect(scope.getState($count)).toBe(1);
  expect(nodeOf(tick).next).toHaveLength(1);
  await allSettled(Rows.instances.at('b').clearFx, { scope });
  expect(nodeOf(tick).next).toHaveLength(0);
});

if (perform)
  test('perform skips an effect cleared before the clock fires', async () => {
    const tick = createEvent();
    const workFx = createEffect(() => 1);
    const $count = createStore(0).on(workFx.done, n => n + 1);
    const Rows = model(() => {
      perform({
        clock: tick,
        target: workFx,
        action: (run: () => void) => run(),
      });
      return {};
    });
    const scope = fork();
    await allSettled(Rows.instances.create, { scope, params: { id: 'a' } });
    await allSettled(tick, { scope });
    expect(scope.getState($count)).toBe(1);
    clearNode(workFx);
    await allSettled(tick, { scope });
    expect(scope.getState($count)).toBe(1);
  });

test.each(['object', 'projected child'])(
  'a released region cannot add a binding (%s)',
  mode => {
    const parent = model(() => ({ Child: model(() => ({})) }));
    const region = createNode();
    const $id = createStore('x');
    const rows = withRegion(region, () =>
      mode === 'object'
        ? model({ n: 1 }).instances
        : parent.instances.at('p').instance.models.Child.instances,
    );
    clearNode(region, { deep: true });
    const before = nodeOf($id).next.length;
    expect(() => rows.$items).toThrow('Model region has been released');
    expect(() => rows.at($id)).toThrow('Model region has been released');
    expect(nodeOf($id).next.length - before).toBe(0);
  },
);

test('a new instance cannot bind to a child of a deleted parent', async () => {
  const makeChild = () => model(() => ({}));
  let child!: ReturnType<typeof makeChild>;
  const parents = model(() => {
    child = makeChild();
    return { Child: child };
  }).instances;
  const $id = createStore('x');
  const scope = fork();
  await allSettled(parents.create, { scope, params: { id: 'p' } });
  await allSettled(parents.delete, { scope, params: 'p' });
  const before = nodeOf($id).next.length;
  const readers = model(() => ({
    state: child.instances.at($id).instance.$state,
  })).instances;
  const $error = createStore<unknown>(null).on(
    readers.createFailed,
    (_, failure) => failure.error,
  );
  await allSettled(readers.create, { scope, params: { id: 'r' } });
  expect(scope.getState($error)).toEqual(
    Error('Model region has been released'),
  );
  expect(nodeOf($id).next.length).toBe(before);
});

test('a released selection cannot subscribe to another source', () => {
  const rows = model({ n: 1 }).instances;
  const region = createNode();
  const selected = withRegion(region, () => rows.filter(row => row.n > 0));
  const $id = createStore('x');
  clearNode(region, { deep: true });
  const before = nodeOf($id).next.length;
  expect(() =>
    selected.filter(
      { selected: $id },
      (_, { selected }, id) => id === selected,
    ),
  ).toThrow('Model region has been released');
  expect(nodeOf($id).next.length).toBe(before);
});

test('sample reads the live instance signal and its listener releases the fork', async () => {
  const tick = createEvent();
  const cancelled = createEvent<Event>();
  const $count = createStore(0).on(cancelled, n => n + 1);
  const requestFx = createEffect((signal: AbortSignal) => {
    signal.addEventListener('abort', scopeBind(cancelled), { once: true });
    return signal.aborted;
  });
  const $abortedAtStart = createStore<boolean | null>(null).on(
    requestFx.doneData,
    (_, value) => value,
  );
  const rows = model(({ created, $signal }) => {
    const $copy = sample({ source: $signal });
    sample({ clock: created, source: $copy, target: requestFx });
    return { ticks: createStore(0).on(tick, n => n + 1) };
  }).instances;
  async function open() {
    const scope = fork();
    await allSettled(rows.create, { scope, params: { id: 'a' } });
    expect(scope.getState($abortedAtStart)).toBe(false);
    return scope;
  }
  const live = await open();
  const abandoned = new WeakRef(await open());
  await collect();
  expect(abandoned.deref()).toBeUndefined();
  await allSettled(rows.delete, { scope: live, params: 'a' });
  expect(live.getState($count)).toBe(1);
});

test.each(['object', 'functional'])(
  'foreign addFx calls release captured %s effects',
  async mode => {
    const other = fork();
    const makeRows = () =>
      mode === 'object'
        ? model({ n: 1 }).instances
        : model(() => ({})).instances;
    let rows: ReturnType<typeof makeRows> | undefined;
    const parents = model(() => {
      rows = makeRows();
      return {};
    }).instances;
    async function cycle() {
      const scope = fork();
      await allSettled(parents.create, { scope, params: { id: 'p' } });
      const addFx = rows!.addFx;
      const ref = new WeakRef(addFx);
      // A promise assertion can keep the rejection stack and the effect alive.
      const result = await scopeBind(addFx, { scope: other })({}).catch(
        error => error.name,
      );
      expect(result).toBe('AbortError');
      await allSettled(parents.delete, { scope, params: 'p' });
      rows = undefined;
      return ref;
    }
    const refs = [];
    for (let i = 0; i < 5; i++) refs.push(await cycle());
    await collect();
    expect(refs.filter(ref => ref.deref())).toHaveLength(0);
    await allSettled(createEvent(), { scope: other });
  },
);

test.each(['inside', 'outside'])(
  'foreign calls release spawn created %s the parent description',
  async where => {
    const other = fork();
    async function cycle() {
      const makeChild = () =>
        model(() => ({
          loadFx: createEffect((n: number) => n + 1),
        }));
      let child!: ReturnType<typeof makeChild>;
      const makeRun = () => spawn(child.loadFx);
      let run!: ReturnType<typeof makeRun>;
      const parents = model(() => {
        child = makeChild();
        if (where === 'inside') run = makeRun();
        return {};
      }).instances;
      const scope = fork();
      await allSettled(parents.create, { scope, params: { id: 'p' } });
      if (where === 'outside') run = makeRun();
      const result = await scopeBind(run, { scope: other })(1).catch(
        error => error.name,
      );
      expect(result).toBe('AbortError');
      await allSettled(parents.delete, { scope, params: 'p' });
      return new WeakRef(run);
    }
    const refs = [];
    for (let i = 0; i < 5; i++) refs.push(await cycle());
    await collect();
    expect(refs.filter(ref => ref.deref())).toHaveLength(0);
    await allSettled(createEvent(), { scope: other });
  },
);

test('foreign spawn rejects before starting a shared job', async () => {
  const other = fork();
  let started = false;
  const job = model(() => ({
    loadFx: createEffect(
      () =>
        new Promise<void>(resolve => {
          started = true;
          resolve();
        }),
    ),
  }));
  async function cycle() {
    const makeRun = () => spawn(job.loadFx);
    let run!: ReturnType<typeof makeRun>;
    const parents = model(() => {
      run = makeRun();
      return {};
    }).instances;
    const scope = fork();
    await allSettled(parents.create, { scope, params: { id: 'p' } });
    const pending = scopeBind(run, { scope: other })();
    expect(await pending.catch(error => error.name)).toBe('AbortError');
    expect(started).toBe(false);
    expect(other.getState(run.pending)).toBe(false);
    await allSettled(parents.delete, { scope, params: 'p' });

    await allSettled(other);
    return new WeakRef(run);
  }
  const ref = await cycle();
  await collect();
  expect(ref.deref()).toBeUndefined();
  await allSettled(createEvent(), { scope: other });
});
