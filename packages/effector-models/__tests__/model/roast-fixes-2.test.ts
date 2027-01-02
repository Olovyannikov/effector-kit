import {
  allSettled,
  createEvent,
  createStore,
  createWatch,
  fork,
  sample,
  serialize,
} from 'effector';
import { describe, expect, test } from 'vitest';

import { child, collection, lens, ref } from '../compat';
import { model } from '../../lib/legacy';

const tick = () => new Promise(done => setTimeout(done, 0));

const counter = () => {
  const inc = createEvent();
  const $count = createStore(0, { sid: 'count' }).on(inc, n => n + 1);

  return { count: $count, inc };
};

describe('model', () => {
  test('delete и следом create одного id в одном такте оставляют экземпляр', async () => {
    const Counters = model(counter, { name: 'rf2-readd' });
    const again = createEvent();

    sample({ clock: again, fn: () => 'x', target: Counters.delete });
    sample({ clock: again, fn: () => 'x', target: Counters.create });

    const scope = fork();

    await allSettled(Counters.create, { scope, params: 'x' });
    await allSettled(again, { scope });
    await tick();

    expect(scope.getState(Counters.$ids)).toEqual(['x']);
    await allSettled(Counters.instance('x').inc, { scope });
    expect(scope.getState(Counters.$instances).x).toEqual({ count: 1 });
  });

  test('create и следом delete в одном такте удаляют экземпляр', async () => {
    const Counters = model(counter, { name: 'rf2-add-del' });
    const flip = createEvent();

    sample({ clock: flip, fn: () => 'x', target: Counters.create });
    sample({ clock: flip, fn: () => 'x', target: Counters.delete });

    const scope = fork();

    await allSettled(Counters.create, { scope, params: 'x' });
    await allSettled(flip, { scope });

    expect(scope.getState(Counters.$ids)).toEqual([]);
  });

  test('id, удалённый в одном scope, читается в гидрированном', async () => {
    const Counters = model(counter, { name: 'rf2-hydrated' });
    const server = fork();

    await allSettled(Counters.create, { scope: server, params: 'x' });

    const values = serialize(server);
    const other = fork();

    await allSettled(Counters.create, { scope: other, params: 'x' });
    await allSettled(Counters.delete, { scope: other, params: 'x' });
    await allSettled(Counters.delete, { scope: server, params: 'x' });
    await tick();

    const client = fork({ values });

    expect(() => Counters.instance('x')).not.toThrow();
    await allSettled(Counters.instance('x').inc, { scope: client });
    expect(client.getState(Counters.$instances).x).toEqual({ count: 1 });
  });
});

describe('collection', () => {
  test('unalias: ссылка через снятый алиас очищается, дочерние удаляются', async () => {
    const Users = collection({ name: 'rf2-users', defaults: { name: '' } });
    const Posts = collection({
      name: 'rf2-posts',
      defaults: { author: null as string | null },
    });
    const Notes = collection({
      name: 'rf2-notes',
      defaults: { userId: '' },
    });

    ref({ from: Posts, field: 'author', to: Users });
    child({ parent: Users, children: Notes, key: 'userId' });

    const scope = fork();

    await allSettled(Users.create, { scope, params: { id: 'u' } });
    await allSettled(Users.alias, { scope, params: { alias: 'me', id: 'u' } });
    await allSettled(Posts.create, {
      scope,
      params: { id: 'p', data: { author: 'me' } },
    });
    await allSettled(Notes.create, {
      scope,
      params: { id: 'n', data: { userId: 'me' } },
    });

    const deleted: string[][] = [];

    createWatch({
      unit: Users.deleted,
      scope,
      fn: ids => deleted.push([...ids]),
    });

    await allSettled(Users.unalias, { scope, params: 'me' });
    await allSettled(Users.unalias, { scope, params: 'nobody' });

    expect(deleted).toEqual([['me']]);
    expect(scope.getState(Posts.$instances).p).toEqual({ author: null });
    expect(scope.getState(Notes.$ids)).toEqual([]);
    expect(scope.getState(Users.$ids)).toEqual(['u']);
  });
});

describe('add после seed', () => {
  const Todos = collection({
    name: 'rf2-add',
    defaults: { title: '' },
    createId: index => `t-${index}`,
  });

  test('занятый засеянный id пропускается', async () => {
    const scope = fork({ values: [Todos.seed({ 't-1': { title: 'A' } })] });

    await allSettled(Todos.add, { scope, params: { title: 'B' } });
    expect(scope.getState(Todos.$ids)).toEqual(['t-1', 't-2']);
  });

  test('с lastId номера не повторяются и после удаления', async () => {
    const scope = fork({
      values: [Todos.seed({ 't-1': { title: 'A' } }, {}, 1)],
    });

    await allSettled(Todos.delete, { scope, params: 't-1' });
    await allSettled(Todos.add, { scope, params: { title: 'B' } });
    expect(scope.getState(Todos.$ids)).toEqual(['t-2']);
  });
});

describe('lens', () => {
  test('$ids не обновляется в scope, когда пишут в другом', async () => {
    const Todos = collection({
      name: 'rf2-lens',
      defaults: { done: false, title: '' },
    });
    const done = lens(Todos).where(todo => todo.done);
    const { $ids } = done;
    const a = fork({
      values: [
        Todos.seed({
          x: { done: true, title: '' },
          y: { done: false, title: '' },
        }),
      ],
    });
    const b = fork({ values: [Todos.seed({ z: { done: true, title: '' } })] });
    let updates = 0;

    await allSettled(Todos.update, {
      scope: a,
      params: { id: 'y', data: { title: '1' } },
    });
    createWatch({ unit: $ids, scope: a, fn: () => (updates += 1) });
    await allSettled(Todos.update, {
      scope: b,
      params: { id: 'z', data: { title: '2' } },
    });
    await allSettled(Todos.update, {
      scope: a,
      params: { id: 'y', data: { title: '3' } },
    });

    expect(a.getState($ids)).toEqual(['x']);
    expect(updates).toBe(0);
  });
});
