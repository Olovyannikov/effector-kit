import {
  allSettled,
  createEvent,
  createStore,
  createEffect,
  fork,
  sample,
  scopeBind,
  serialize,
  is,
} from 'effector';
import { expect, test } from 'vitest';
import { model, spawn, type Context } from '../lib';

function projects() {
  return model(
    ({ created }: Context<string>) => {
      const Tasks = model(({ created }: Context<string>) => {
        const rename = createEvent<string>();
        const $title = createStore('')
          .on(created, (_, v) => v)
          .on(rename, (_, v) => v);
        return { title: $title, rename, renamed: rename.map(v => v) };
      });
      sample({
        clock: created,
        fn: payload => ({ id: 't', payload }),
        target: Tasks.instances.create,
      });
      return { Tasks, count: Tasks.instances.$ids.map(ids => ids.length) };
    },
    { name: 'projects' },
  );
}

test('nested bindings work before creation, follow the selector and survive replacement', async () => {
  const Projects = projects();
  const select = createEvent<string>();
  const $id = createStore('a').on(select, (_, id) => id);
  const Tasks = Projects.instances.at($id).Tasks;
  const task = Tasks.instances.at('t');
  const log: string[] = [];
  task.instance.created.watch(v => log.push('created ' + v));
  task.renamed.watch(v => log.push(v));
  task.instance.deleted.watch(v => log.push('deleted ' + v.title));
  const scope = fork();
  const row = () => scope.getState(task.instance.$state);
  const change = scopeBind(task.rename, { scope });
  change('missing');
  expect(row()).toBeNull();
  const create = scopeBind(Projects.instances.create, { scope });
  create([
    { id: 'a', payload: 'first' },
    { id: 'b', payload: 'second' },
  ]);
  expect(row()).toEqual({ title: 'first' });
  expect(is.targetable(task.renamed)).toBe(false);
  expect(scope.getState(Projects.instances.$state)).toEqual({
    a: { count: 1 },
    b: { count: 1 },
  });
  change('A');
  scopeBind(select, { scope })('b');
  expect(row()).toEqual({ title: 'second' });
  change('B');
  scopeBind(Projects.instances.delete, { scope })('b');
  expect(row()).toBeNull();
  expect(scope.getState(Tasks.instances.$ids)).toEqual([]);
  create({ id: 'b', payload: 'again' });
  expect(log).toEqual([
    'created first',
    'A',
    'B',
    'deleted B',
    'created again',
  ]);
  const snapshot = JSON.parse(JSON.stringify(serialize(scope)));
  expect(Object.keys(snapshot)).toEqual(['projects']);
  const client = fork({ values: snapshot });
  expect(client.getState(task.instance.$state)).toBeNull();
  await allSettled(task.rename, { scope: client, params: 'client' });
  expect(client.getState(task.instance.$state)).toEqual({ title: 'client' });
  expect(client.getState(Projects.instances.$ids)).toEqual(['a']);
  await allSettled(Projects.instances.activate, { scope: client });
  expect(client.getState(Projects.instances.$ids)).toEqual(['a', 'b']);
  expect(row()).toEqual({ title: 'again' });
});

test('a child failure rolls back the full batch and reports the path', () => {
  const log: string[] = [];
  const Projects = model(({ id, created, deleted }) => {
    const Tasks = model(({ id, deleted }) => {
      if (id === 'bad') throw Error('invalid task');
      deleted.watch(() => log.push('cleanup ' + id));
      return {};
    });
    sample({
      clock: created,
      fn: () => ({ id }),
      target: Tasks.instances.create,
    });
    deleted.watch(() => log.push('cleanup parent ' + id));
    return { Tasks };
  });
  const a = Projects.instances.at('a').Tasks;
  a.instances.created.watch(() => log.push('created child'));
  Projects.instances.created.watch(() => log.push('created parent'));
  const failures: unknown[] = [];
  Projects.instances.createFailed.watch(({ id, path }) =>
    failures.push({ id, path }),
  );
  Projects.instances.create([{ id: 'a' }, { id: 'bad' }]);
  expect(Projects.instances.$ids.getState()).toEqual([]);
  expect(a.instances.$ids.getState()).toEqual([]);
  expect(failures).toEqual([
    { id: 'bad', path: [{ model: 'Tasks', id: 'bad' }] },
  ]);
  expect(log).toEqual(['cleanup parent a', 'cleanup a', 'cleanup parent bad']);
  Projects.instances.create({ id: 'a' });
  expect(a.instances.$ids.getState()).toEqual(['a']);
  Projects.instances.delete('a');
});

test('parent deletion sees child state, cleans private children and finishes bottom up', () => {
  const log: string[] = [];
  const Projects = model(({ created, deleted }) => {
    const child = () =>
      model(({ id, deleted }) => {
        deleted.watch(() => log.push('stop ' + id));
        return { bye: deleted.map(() => true) };
      });
    const Visible = child(),
      Hidden = child();
    for (const [id, m] of [
      ['visible', Visible],
      ['hidden', Hidden],
    ] as const)
      sample({
        clock: created,
        fn: () => ({ id }),
        target: m.instances.create,
      });
    sample({
      clock: deleted,
      source: Visible.instances.$ids,
      target: createEffect((ids: string[]) => {
        log.push('parent ' + ids.join(','));
      }),
    });
    return { Visible };
  });
  const Visible = Projects.instances.at('a').Visible;
  Visible.instances.at('visible').bye.watch(() => log.push('bye'));
  Visible.instances.deleted.watch(() => log.push('deleted child'));
  Projects.instances.deleted.watch(() => log.push('deleted parent'));
  Projects.instances.create({ id: 'a' });
  Projects.instances.delete('a');
  expect(log).toEqual([
    'parent visible',
    'stop visible',
    'stop hidden',
    'bye',
    'deleted child',
    'deleted parent',
  ]);
});

test('Food cancels a nested payment when its placement closes', async () => {
  const Placements = model(() => {
    const Payments = model(() => ({ answered: createEvent<boolean>() }));
    return { Payments };
  });
  const Payments = Placements.instances.at('order').Payments;
  const payFx = spawn(Payments, async row => row.instance.once('answered'), {
    key: () => 'card',
  });
  const scope = fork();
  scopeBind(Placements.instances.create, { scope })({ id: 'order' });
  const pending = scopeBind(payFx, { scope })(undefined);
  expect(scope.getState(Payments.instances.$ids)).toEqual(['card']);
  scopeBind(Placements.instances.delete, { scope })('order');
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(scope.getState(Payments.instances.$ids)).toEqual([]);
});

test('parent projections and child membership change together', () => {
  const Projects = projects();
  const project = Projects.instances.at('a');
  const Tasks = project.Tasks;
  const values: string[] = [];
  const logFx = createEffect((v: string) => {
    values.push(v);
  });
  sample({
    clock: project.instance.$state,
    source: Tasks.instances.$ids,
    fn: (ids, parent) => parent?.count + '/' + ids.length,
    target: logFx,
  });
  Projects.instances.create({ id: 'a', payload: 'first' });
  Tasks.instances.create({ id: 'b', payload: 'second' });
  Tasks.instances.delete('t');
  expect(values).toEqual(['1/1', '2/2', '1/1']);
  Projects.instances.delete('a');
});

test('a command issued through a three-level binding activates a cold root', () => {
  const Groups = model(
    ({ created }) => {
      const Projects = projects();
      sample({
        clock: created,
        fn: () => ({ id: 'p', payload: 'task' }),
        target: Projects.instances.create,
      });
      return { Projects };
    },
    { name: 'groups' },
  );
  const task = Groups.instances
    .at('g')
    .Projects.instances.at('p')
    .Tasks.instances.at('t');
  const server = fork();
  scopeBind(Groups.instances.create, { scope: server })({ id: 'g' });
  const client = fork({
    values: JSON.parse(JSON.stringify(serialize(server))),
  });
  const seen: string[] = [];
  task.renamed.watch(value => seen.push(value));
  scopeBind(task.rename, { scope: client })('updated');
  expect(seen).toEqual(['updated']);
  expect(client.getState(task.instance.$state)).toEqual({ title: 'updated' });
  expect(server.getState(task.instance.$state)).toEqual({ title: 'task' });
});

test('failed construction does not lock the public child interface', () => {
  let failed = true;
  const Groups = model(({ id, created }) => {
    const Items = model(() => {
      if (failed && id === 'bad') throw Error('unavailable');
      if (failed) return { run: createEvent() };
      return { run: createEvent().map(() => undefined) };
    });
    sample({
      clock: created,
      fn: () => ({ id: 'i' }),
      target: Items.instances.create,
    });
    return { Items };
  });
  const item = Groups.instances.at('good').Items.instances.at('i');
  const run = item.run;
  Groups.instances.create([{ id: 'good' }, { id: 'bad' }]);
  failed = false;
  Groups.instances.create({ id: 'good' });
  expect(item.instance.$state.getState()).toEqual({});
  expect(is.targetable(run)).toBe(false);
  Groups.instances.delete('good');
});
