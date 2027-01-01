import {
  allSettled,
  createEvent,
  createStore,
  fork,
  sample,
  serialize,
} from 'effector';
import { expect, test } from 'vitest';
import { model, KeyTakenError, type Context } from '../../lib';

function editor({ created, reset }: Context<string>) {
  const edit = createEvent<string>();
  const title = createStore('')
    .on(created, (_, v) => v)
    .on(edit, (_, v) => v)
    .reset(reset);
  const changes = createStore(0).on(edit, n => n + 1);
  return { title, changes, edit };
}

test('reset only affects opted-in local units, including a changing selection', async () => {
  const Editors = model(editor);
  const i = Editors.instances;
  const select = createEvent<string | null>();
  const $id = createStore<string | null>(null).on(select, (_, id) => id);
  const selected = i.at($id).instance;
  const a = fork(),
    b = fork();
  for (const scope of [a, b])
    await allSettled(i.create, {
      scope,
      params: [
        { id: 'a', payload: 'A' },
        { id: 'b', payload: 'B' },
      ],
    });
  await allSettled(selected.reset, { scope: a });
  await allSettled(selected.delete, { scope: a });
  await allSettled(selected.create, { scope: a, params: 'ignored' });
  expect(a.getState(i.$items)).toEqual([
    { title: 'A', changes: 0 },
    { title: 'B', changes: 0 },
  ]);
  await allSettled(select, { scope: a, params: 'b' });
  await allSettled(Editors.edit, {
    scope: a,
    params: { id: 'b', payload: 'draft' },
  });
  await allSettled(selected.reset, { scope: a });
  expect(a.getState(selected.$state)).toEqual({ title: '', changes: 1 });
  await allSettled(selected.delete, { scope: a });
  expect(a.getState(i.$count)).toBe(1);
  await allSettled(selected.create, { scope: a, params: 'new' });
  expect(a.getState(selected.$state)).toEqual({ title: 'new', changes: 0 });
  await allSettled(i.reset, { scope: a, params: ['a', 'missing'] });
  expect(a.getState(i.$items).map(v => v.title)).toEqual(['', 'new']);
  await allSettled(i.resetAll, { scope: a });
  expect(a.getState(i.$items).map(v => v.title)).toEqual(['', '']);
  expect(b.getState(i.$items).map(v => v.title)).toEqual(['A', 'B']);
});

test('addFx publishes one complete batch with initial state per id, including array payloads', async () => {
  const Rows = model(
    ({ created }: Context<number[]>) => ({
      values: createStore<number[]>([]).on(created, (_, v) => v),
    }),
    { createId: String },
  );
  const i = Rows.instances;
  const $log = createStore<unknown[]>([], { serialize: 'ignore' }).on(
    sample({
      clock: i.created,
      source: i.$ids,
      batch: false,
      fn: (ids, event) => ({ ids, event }),
    }),
    (log, e) => [...log, e],
  );
  const scope = fork();
  expect(await allSettled(i.addFx, { scope, params: [] })).toEqual({
    status: 'done',
    value: [],
  });
  expect(
    await allSettled(i.addFx, {
      scope,
      params: [{ payload: [1, 2] }, { payload: [3] }],
    }),
  ).toEqual({ status: 'done', value: ['1', '2'] });
  expect(scope.getState($log)).toEqual([
    {
      ids: ['1', '2'],
      event: { id: '1', payload: [1, 2], state: { values: [1, 2] } },
    },
    {
      ids: ['1', '2'],
      event: { id: '2', payload: [3], state: { values: [3] } },
    },
  ]);
});

test('a failed batch rolls back ids, state and public creation facts', async () => {
  const error = Error('bad row');
  let fail = true;
  const i = model(
    ({ id }) => {
      if (fail && id === '2') throw error;
      return { value: createStore(id) };
    },
    { createId: String },
  ).instances;
  const $log = createStore<string[]>([], { serialize: 'ignore' })
    .on(i.created, (log, e) => [...log, e.id])
    .on(i.createFailed, (log, e) => [...log, 'failed ' + e.id]);
  const scope = fork();
  expect(await allSettled(i.addFx, { scope, params: [{}, {}] })).toEqual({
    status: 'fail',
    value: error,
  });
  expect(scope.getState(i.$ids)).toEqual([]);
  expect(scope.getState($log)).toEqual(['failed 2']);
  fail = false;
  expect(await allSettled(i.addFx, { scope, params: undefined })).toEqual({
    status: 'done',
    value: ['1'],
  });
  expect(scope.getState($log)).toEqual(['failed 2', '1']);
});

test('generated ids skip explicit and saved ids, and survive deletion and serialization', async () => {
  const i = model(editor, { name: 'editors', createId: String }).instances;
  const server = fork();
  await allSettled(i.create, {
    scope: server,
    params: { id: '1', payload: 'saved' },
  });
  expect(
    await allSettled(i.addFx, { scope: server, params: { payload: 'two' } }),
  ).toEqual({ status: 'done', value: ['2'] });
  await allSettled(i.delete, { scope: server, params: '2' });
  await allSettled(i.create, {
    scope: server,
    params: { id: '3', payload: 'next' },
  });
  const client = fork({
    values: JSON.parse(JSON.stringify(serialize(server))),
  });
  expect(
    await allSettled(i.addFx, { scope: client, params: { payload: 'four' } }),
  ).toEqual({ status: 'done', value: ['4'] });
  expect(client.getState(i.$ids)).toEqual(['4']);
  await allSettled(i.reset, { scope: client, params: '1' });
  expect(client.getState(i.$ids)).toEqual(['1', '4']);
  expect(client.getState(i.$state)['1']?.title).toBe('');
  await allSettled(i.activate, { scope: client });
  expect(client.getState(i.$items).map(row => row.title)).toEqual([
    '',
    'next',
    'four',
  ]);
});

test('a repeating generator rejects without creating a partial batch', async () => {
  const i = model(() => ({}), { createId: () => 'fixed' }).instances;
  const scope = fork();
  const result = await allSettled(i.addFx, { scope, params: [{}, {}] });
  expect(result.status).toBe('fail');
  expect(result.value).toBeInstanceOf(KeyTakenError);
  expect(scope.getState(i.$ids)).toEqual([]);
});

test('two calls in one tick keep their own results and fork counters', async () => {
  const i = model(editor, { name: 'edit' }).instances;
  const start = createEvent();
  sample({
    clock: start,
    target: [
      i.addFx.prepend<void>(() => [{ payload: 'a' }, { payload: 'b' }]),
      i.addFx.prepend<void>(() => ({ payload: 'c' })),
    ],
  });
  const $results = createStore<unknown[]>([], { serialize: 'ignore' }).on(
    i.addFx.done,
    (log, call) => [...log, call],
  );
  const a = fork(),
    b = fork();
  await Promise.all([
    allSettled(start, { scope: a }),
    allSettled(start, { scope: b }),
  ]);
  for (const scope of [a, b]) {
    expect(scope.getState($results)).toHaveLength(2);
    expect(scope.getState($results)).toContainEqual({
      params: [{ payload: 'a' }, { payload: 'b' }],
      result: ['edit-1', 'edit-2'],
    });
    expect(scope.getState($results)).toContainEqual({
      params: { payload: 'c' },
      result: ['edit-3'],
    });
    expect(scope.getState(i.$items).map(row => row.title)).toEqual([
      'a',
      'b',
      'c',
    ]);
  }
});

test('nested additions follow selection, preserve counters on cold deletion and reject missing parents', async () => {
  const Projects = model(
    () => ({ Editors: model(editor, { createId: String }) }),
    { name: 'projects' },
  );
  const select = createEvent<string | null>();
  const $selected = createStore<string | null>(null, {
    serialize: 'ignore',
  }).on(select, (_, v) => v);
  const i = Projects.instances.at($selected).instance.models.Editors.instances;
  const server = fork();
  await allSettled(Projects.instances.create, {
    scope: server,
    params: [{ id: 'p' }, { id: 'q' }],
  });
  const add = (scope: ReturnType<typeof fork>) =>
    allSettled(i.addFx, { scope, params: { payload: 'draft' } });
  expect(await add(server)).toMatchObject({
    status: 'fail',
    value: { name: 'AbortError' },
  });
  for (const id of ['p', 'q']) {
    await allSettled(select, { scope: server, params: id });
    expect(await add(server)).toEqual({ status: 'done', value: ['1'] });
  }
  const client = fork({
    values: JSON.parse(JSON.stringify(serialize(server))),
  });
  await allSettled(select, { scope: client, params: 'p' });
  await allSettled(i.delete, { scope: client, params: '1' });
  expect(client.getState(Projects.instances.$ids)).toEqual([]);
  const next = fork({ values: JSON.parse(JSON.stringify(serialize(client))) });
  await allSettled(select, { scope: next, params: 'p' });
  expect(await add(next)).toEqual({ status: 'done', value: ['2'] });
  expect(next.getState(i.$ids)).toEqual(['2']);
  await allSettled(Projects.instances.delete, { scope: next, params: 'p' });
  expect(await add(next)).toMatchObject({
    status: 'fail',
    value: { name: 'AbortError' },
  });
});

test('created reports initial values before reactions to the first row edit the second', async () => {
  const Editors = model(editor);
  const i = Editors.instances;
  const $seen = createStore<string[]>([], { serialize: 'ignore' }).on(
    i.created,
    (log, e) => [...log, e.state.title],
  );
  sample({
    clock: i.created,
    filter: e => e.id === 'a',
    fn: () => ({ id: 'b', payload: 'edited' }),
    target: Editors.edit,
  });
  const scope = fork();
  await allSettled(i.create, {
    scope,
    params: [
      { id: 'a', payload: 'a' },
      { id: 'b', payload: 'b' },
    ],
  });
  expect(scope.getState($seen)).toEqual(['a', 'b']);
  expect(scope.getState(i.$state).b?.title).toBe('edited');
});
