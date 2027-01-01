import {
  allSettled,
  createEvent,
  createStore,
  fork,
  sample,
  serialize,
} from 'effector';
import { expect, test } from 'vitest';
import { form } from '../../lib';

test('a same-tick submit captures its own values even if the same form is edited again', async () => {
  const order = form({ name: 'storage-order', initial: { title: '' } });
  const submitTwice = createEvent();
  const $sent = createStore<string[]>([], { serialize: 'ignore' }).on(
    order.submitted,
    (log, { values }) => [...log, values.title],
  );
  const change = (value: string) =>
    order.change.prepend(() => ({ field: 'title' as const, value }));
  const submit = () => order.submit.prepend(() => ({}));
  sample({
    clock: submitTwice,
    target: [change('first'), submit(), change('second'), submit()],
  });
  const scope = fork();
  await allSettled(submitTwice, { scope });
  expect(scope.getState($sent)).toEqual(['first', 'second']);
  expect(scope.getState(order.$state).default?.submitCount).toBe(2);
  expect(scope.getState(order.$ids)).toEqual(['default']);
});

test('legacy snapshots round-trip with the same sid, row ids and no transient metadata', async () => {
  const order = form({
    name: 'storage-hydrate',
    initial: { title: '' },
    lists: { items: { initial: { qty: 1 } } },
  });
  const sid = 'effector-models:form:storage-hydrate';
  const initial = { ...order.initialState, values: { title: 'server' } };
  const scope = fork({
    values: {
      [sid]: { ids: ['one'], instances: { one: initial }, aliases: {} },
    },
  });
  expect(scope.getState(order.$state).one?.values.title).toBe('server');
  await allSettled(order.lists.items.append, {
    scope,
    params: { id: 'one', count: 2 },
  });
  const data = JSON.parse(JSON.stringify(serialize(scope)));
  expect(Object.keys(data)).toEqual([sid]);
  expect(Object.keys(data[sid]).sort()).toEqual([
    'aliases',
    'ids',
    'instances',
  ]);
  const client = fork({ values: data });
  expect(client.getState(order.$state)).toBe(
    client.getState(order.model.$instances),
  );
  await allSettled(order.lists.items.move, {
    scope: client,
    params: { id: 'one', row: 'r2', to: 0 },
  });
  await allSettled(order.lists.items.append, {
    scope: client,
    params: { id: 'one' },
  });
  expect(client.getState(order.$state).one?.lists.items.ids).toEqual([
    'r2',
    'r1',
    'r3',
  ]);
  expect(scope.getState(order.$state).one?.lists.items.ids).toEqual([
    'r1',
    'r2',
  ]);
});

test('first write creates a row only on change, including ids inherited from Object.prototype', async () => {
  const profile = form({ name: 'storage-keys', initial: { name: '' } });
  const scope = fork();
  await allSettled(profile.reset, { scope, params: {} });
  expect(scope.getState(profile.$ids)).toEqual([]);
  for (const id of ['__proto__', 'constructor', '2', '1']) {
    await allSettled(profile.change, {
      scope,
      params: { id, field: 'name', value: id },
    });
  }
  expect(scope.getState(profile.$ids)).toEqual([
    '__proto__',
    'constructor',
    '2',
    '1',
  ]);
  expect(scope.getState(profile.$state)['__proto__']?.values.name).toBe(
    '__proto__',
  );
  await allSettled(profile.delete, { scope, params: ['2', '__proto__'] });
  expect(scope.getState(profile.$ids)).toEqual(['constructor', '1']);
  expect(Object.hasOwn(scope.getState(profile.$state), '__proto__')).toBe(
    false,
  );
});

test('seeding and restoring a saved form never replay its submission', async () => {
  const order = form({ name: 'storage-restore', initial: { title: '' } });
  const $sent = createStore(0, { serialize: 'ignore' }).on(
    order.submitted,
    count => count + 1,
  );
  const initial = { ...order.initialState, values: { title: 'saved' } };
  const scope = fork({ values: [order.model.seed({ a: initial })] });
  expect(scope.getState(order.$state).a).toBe(initial);
  expect(scope.getState(order.$ids)).toEqual(['a']);
  await allSettled(order.submit, { scope, params: { id: 'a' } });
  const saved = scope.getState(order.model.$state);
  expect(scope.getState($sent)).toBe(1);

  await allSettled(order.model.clear, { scope });
  expect(scope.getState(order.$ids)).toEqual([]);
  await allSettled(order.model.restore, { scope, params: saved });
  expect(scope.getState(order.$state).a?.submitCount).toBe(1);
  expect(scope.getState($sent)).toBe(1);
});
