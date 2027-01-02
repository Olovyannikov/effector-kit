import {
  allSettled,
  combine,
  createEffect,
  createEvent,
  createStore,
  fork,
  sample,
  scopeBind,
  serialize,
  type Effect,
  type Node,
} from 'effector';
import { test, expect } from 'vitest';
import { model } from '../../lib';

const aborted = { status: 'fail', value: { name: 'AbortError' } };

test('a captured instance effect runs only in its owning fork and lifetime', async () => {
  const calls: string[] = [];
  let localFx!: Effect<void, string>;
  const rows = model(({ id }) => {
    localFx = createEffect(() => {
      calls.push(id);
      return id;
    });
    return { localFx };
  }).instances;
  const scope = fork();
  const other = fork();
  await allSettled(rows.create, { scope, params: { id: 'a' } });
  const savedFx = localFx;
  expect(await allSettled(savedFx, { scope })).toEqual({
    status: 'done',
    value: 'a',
  });
  expect(await allSettled(savedFx, { scope: other })).toMatchObject(aborted);
  const trigger = createEvent();
  sample({ clock: trigger, target: savedFx });
  await allSettled(trigger, { scope: other });
  await allSettled(rows.delete, { scope, params: 'a' });
  await allSettled(rows.create, { scope, params: { id: 'a' } });
  expect(await allSettled(savedFx, { scope })).toMatchObject(aborted);
  await allSettled(scope);
  await expect(scopeBind(savedFx, { scope: other })()).rejects.toMatchObject(
    aborted.value,
  );
  await allSettled(rows.at('a').localFx, { scope });
  expect(calls).toEqual(['a', 'a']);
});

test('a captured child addFx still settles after its owner is deleted', async () => {
  const makeTasks = () => model(() => ({}));
  let local!: ReturnType<typeof makeTasks>;
  const parents = model(() => {
    local = makeTasks();
    return { Tasks: local };
  }).instances;
  const scope = fork();
  const other = fork();
  await allSettled(parents.create, { scope, params: { id: 'p' } });
  const add = local.instances.addFx;
  const projected = parents.at('p').instance.models.Tasks.instances.addFx;
  await allSettled(parents.delete, { scope, params: 'p' });
  expect(await allSettled(add, { scope: other, params: {} })).toMatchObject(
    aborted,
  );
  await allSettled(createEvent(), { scope: other });
  await allSettled(parents.create, { scope, params: { id: 'p' } });
  await expect(scopeBind(add, { scope })({})).rejects.toMatchObject(
    aborted.value,
  );
  expect(await allSettled(projected, { scope, params: {} })).toEqual({
    status: 'done',
    value: ['model-1'],
  });
});

test('derived signals use the new lifetime without replacing saved sibling values', async () => {
  const jobs = model(
    ({ $signal }) => {
      const edit = createEvent<string>();
      const $title = createStore('').on(edit, (_, value) => value);
      return {
        edit,
        title: $title,
        signal: $signal,
        data: combine({ signal: $signal, title: $title }),
        nested: $signal.map(signal => [{ signal }]),
      };
    },
    { name: 'jobs' },
  ).instances;
  const server = fork();
  await allSettled(jobs.create, { scope: server, params: { id: 'a' } });
  await allSettled(jobs.at('a').edit, { scope: server, params: 'Draft' });
  const values = JSON.parse(JSON.stringify(serialize(server)));
  const a = fork({ values });
  const b = fork({ values });
  for (const scope of [a, b]) {
    await allSettled(jobs.activate, { scope });
    const row = scope.getState(jobs.$state).a!;
    expect(row.data.title).toBe('Draft');
    expect(row.data.signal).toBe(row.signal);
    expect(row.nested[0]!.signal).toBe(row.signal);
  }
  expect(values.jobs.instances.a.state).toEqual({ title: 'Draft' });
  const first = a.getState(jobs.$state).a!.data.signal;
  await allSettled(jobs.delete, { scope: a, params: 'a' });
  expect(first.aborted).toBe(true);
  expect(b.getState(jobs.$state).a!.data.signal.aborted).toBe(false);
});

test('a child can sample its restored parent signal independently of its own', async () => {
  const parents = model(
    ({ $signal }) => ({
      signal: $signal,
      Child: model(({ $signal: own }) => ({
        inherited: sample({ source: $signal }),
        own,
      })),
    }),
    { name: 'parents' },
  ).instances;
  const child = parents.at('p').instance.models.Child.instances;
  const scope = fork();
  await allSettled(parents.create, { scope, params: { id: 'p' } });
  await allSettled(child.create, { scope, params: { id: 'c' } });
  const client = fork({ values: JSON.parse(JSON.stringify(serialize(scope))) });
  await allSettled(parents.activate, { scope: client });
  const row = client.getState(child.$state).c!;
  expect(row.inherited).toBe(client.getState(parents.$state).p!.signal);
  await allSettled(child.delete, { scope: client, params: 'c' });
  expect(row.own.aborted).toBe(true);
  expect(row.inherited.aborted).toBe(false);
  await allSettled(parents.delete, { scope: client, params: 'p' });
  expect(row.inherited.aborted).toBe(true);
});

function privateModel() {
  const makeRows = () => model({ n: 1 }).instances;
  let rows!: ReturnType<typeof makeRows>;
  const parents = model(() => {
    rows = makeRows();
    return { count: rows.$count };
  }).instances;
  return { parents, getRows: () => rows };
}

test('a private object model only accepts writes in its owning fork', async () => {
  const { parents, getRows } = privateModel();
  const scope = fork();
  const other = fork();
  await allSettled(parents.create, { scope, params: { id: 'p' } });
  const rows = getRows();
  const params = { ids: ['a'], instances: { a: { n: 2 } }, lastId: 0 };
  await allSettled(rows.create, { scope: other, params: { id: 'foreign' } });
  await allSettled(rows.restore, { scope: other, params });
  expect(
    await allSettled(rows.addFx, { scope: other, params: {} }),
  ).toMatchObject(aborted);
  expect(other.getState(rows.$ids)).toEqual([]);
  await allSettled(rows.restore, { scope, params });
  expect(await allSettled(rows.addFx, { scope, params: {} })).toEqual({
    status: 'done',
    value: ['model-1'],
  });
  expect(scope.getState(rows.$ids)).toEqual(['a', 'model-1']);
  expect(scope.getState(parents.$state).p?.count).toBe(2);
  await allSettled(parents.delete, { scope, params: 'p' });
  expect(await allSettled(rows.addFx, { scope, params: {} })).toMatchObject(
    aborted,
  );
});

test('a global private object model does not accept a fork as its owner', async () => {
  const { parents, getRows } = privateModel();
  parents.create({ id: 'p' });
  const rows = getRows();
  const scope = fork();
  await allSettled(rows.create, { scope, params: { id: 'foreign' } });
  expect(scope.getState(rows.$ids)).toEqual([]);
  await expect(rows.addFx()).resolves.toEqual(['model-1']);
  parents.delete('p');
  await expect(rows.addFx()).rejects.toMatchObject(aborted.value);
});

test.each(['filter', 'sortBy'])(
  'late %s on a private object model releases subscriptions',
  async mode => {
    const { parents, getRows } = privateModel();
    const scope = fork();
    const $id = createStore('x');
    const links = () =>
      ($id as typeof $id & { graphite: Node }).graphite.next.length;
    const start = links();
    await allSettled(parents.create, { scope, params: { id: 'p' } });
    const rows = getRows();
    const selected =
      mode === 'filter'
        ? rows.filter({ id: $id }, (_, s, id) => s.id === id)
        : rows.sortBy({ id: $id }, (a, b, s) =>
            s.id === 'x' ? a.n - b.n : b.n - a.n,
          );
    const $state = selected.$state;
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    expect(scope.getState($state)).toEqual({ x: { n: 1 } });
    await allSettled(parents.delete, { scope, params: 'p' });
    expect(links()).toBe(start);
    expect(() => selected.delete).toThrow('Model region has been released');
  },
);

test('private seed cannot expose a writable store to another fork', async () => {
  const { parents, getRows } = privateModel();
  const scope = fork();
  await allSettled(parents.create, { scope, params: { id: 'p' } });
  const rows = getRows();
  expect(() => rows.seed({ foreign: { n: 2 } })).toThrow(
    'Cannot seed a private object model',
  );
  const root = model({ n: 1 }).instances;
  const other = fork({ values: [root.seed({ a: { n: 2 } })] });
  expect(other.getState(root.$state)).toEqual({ a: { n: 2 } });
});

test('foreign projected child commands cannot write', async () => {
  const projects = model(() => ({ Tasks: model(() => ({})) })).instances;
  const bind = () => projects.at('p').instance.models.Tasks.instances;
  let tasks!: ReturnType<typeof bind>;
  const reader = model(() => {
    tasks = bind();
    return {};
  }).instances;
  const a = fork(),
    b = fork();
  for (const scope of [a, b])
    await allSettled(projects.create, { scope, params: { id: 'p' } });
  await allSettled(reader.create, { scope: a, params: { id: 'r' } });
  await allSettled(tasks.create, { scope: b, params: { id: 'ok' } });
  expect(
    b.getState(projects.at('p').instance.models.Tasks.instances.$ids),
  ).toEqual([]);
  const result = await allSettled(tasks.addFx, { scope: b, params: {} });
  expect(result).toMatchObject(aborted);
  expect(
    b.getState(projects.at('p').instance.models.Tasks.instances.$ids),
  ).toEqual([]);
  expect(
    a.getState(projects.at('p').instance.models.Tasks.instances.$ids),
  ).toEqual([]);
});

test('a live local addFx reports foreign failures in the graph', async () => {
  const make = () => model(() => ({})).instances;
  let rows!: ReturnType<typeof make>;
  const p = model(() => {
    rows = make();
    return {};
  }).instances;
  const owner = fork(),
    other = fork();
  await allSettled(p.create, { scope: owner, params: { id: 'p' } });
  const $names = createStore<string[]>([]).on(
    rows.addFx.failData,
    (s, error) => [...s, error instanceof Error ? error.name : String(error)],
  );
  const $statuses = createStore<string[]>([]).on(
    rows.addFx.finally,
    (s, { status }) => [...s, status],
  );
  const go = createEvent();
  sample({ clock: go, fn: () => ({}), target: rows.addFx });
  await allSettled(go, { scope: other });
  const result = await allSettled(rows.addFx, { scope: other, params: {} });
  expect(result).toMatchObject(aborted);
  expect(other.getState($statuses)).toEqual(['fail', 'fail']);
  expect(other.getState($names)).toEqual(['AbortError', 'AbortError']);
});
