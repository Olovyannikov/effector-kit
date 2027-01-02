import {
  allSettled,
  attach,
  createEvent,
  createNode,
  createStore,
  createWatch,
  createEffect,
  fork,
  launch,
  sample,
  scopeBind,
  serialize,
  is,
  type Store,
} from 'effector';
import { expect, test } from 'vitest';
import { model, spawn, type Context } from '../../lib';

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
  const Tasks = Projects.instances.at($id).instance.models.Tasks;
  const task = Tasks.instances.at('t');
  const log: string[] = [];
  task.instance.created.watch(v => log.push('created ' + v));
  task.outputs.renamed.watch(v => log.push(v));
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
  expect(is.targetable(task.outputs.renamed)).toBe(false);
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

test('a sibling instance can expose the state and command of its own task binding', async () => {
  const Projects = model(() => {
    const Tasks = model(({ id }) => ({ title: createStore(id) }));
    const Readers = model(() => {
      const task = Tasks.instances.at('t').instance;
      return { selected: task.$state, remove: task.delete };
    });
    return { Tasks, Readers };
  });
  const scope = fork();
  const project = Projects.instances.at('p');
  const tasks = project.instance.models.Tasks.instances;
  const readers = project.instance.models.Readers.instances;
  await allSettled(Projects.instances.create, { scope, params: { id: 'p' } });
  await allSettled(tasks.create, { scope, params: { id: 't' } });
  await allSettled(readers.create, {
    scope,
    params: [{ id: 'a' }, { id: 'b' }],
  });
  expect(scope.getState(readers.$state)).toEqual({
    a: { selected: { title: 't' } },
    b: { selected: { title: 't' } },
  });

  await allSettled(readers.delete, { scope, params: 'a' });
  await allSettled(readers.at('b').remove, { scope });
  expect(scope.getState(tasks.$ids)).toEqual([]);
  expect(scope.getState(readers.$state)).toEqual({ b: { selected: null } });
  await allSettled(tasks.create, { scope, params: { id: 't' } });
  expect(scope.getState(readers.$state)).toEqual({
    b: { selected: { title: 't' } },
  });
});

test('a nested binding receives final events for the task selected before each deletion batch', async () => {
  const Groups = model(() => ({
    Projects: model(() => ({
      Tasks: model(({ id, deleted }) => ({
        title: createStore(id),
        closed: deleted.map(() => id),
      })),
    })),
  }));
  const Projects = Groups.instances.at('g').instance.models.Projects;
  const tasks = Projects.instances.at('p').instance.models.Tasks.instances;
  const first = tasks.at(tasks.$ids.map(ids => ids[0] ?? null));
  const $log = createStore<string[]>([])
    .on(first.outputs.closed, (log, id) => [...log, 'closed ' + id])
    .on(first.instance.deleted, (log, row) => [...log, 'deleted ' + row.title]);
  const scope = fork();
  await allSettled(Groups.instances.create, { scope, params: { id: 'g' } });
  await allSettled(Projects.instances.create, { scope, params: { id: 'p' } });
  await allSettled(tasks.create, {
    scope,
    params: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
  });

  await allSettled(tasks.delete, { scope, params: ['a', 'b'] });
  expect(scope.getState($log)).toEqual(['closed a', 'deleted a']);
  expect(scope.getState(first.instance.$state)).toEqual({ title: 'c' });
  await allSettled(Projects.instances.delete, { scope, params: 'p' });
  expect(scope.getState($log)).toEqual([
    'closed a',
    'deleted a',
    'closed c',
    'deleted c',
  ]);
});

test('deleting the last task reports its removal even when the selected project changes', async () => {
  const Projects = projects();
  const $active = Projects.instances.$state.map(
    state => Object.keys(state).find(id => state[id]!.count > 0) ?? null,
  );
  const tasks = Projects.instances.at($active).instance.models.Tasks.instances;
  const $removed = createStore<string[]>([]).on(tasks.deleted, (log, task) => [
    ...log,
    task.state.title,
  ]);
  const scope = fork();
  await allSettled(Projects.instances.create, {
    scope,
    params: [
      { id: 'a', payload: 'first' },
      { id: 'b', payload: 'second' },
    ],
  });

  await allSettled(tasks.delete, { scope, params: 't' });
  expect(scope.getState($removed)).toEqual(['first']);
  expect(scope.getState($active)).toBe('b');
  await allSettled(tasks.delete, { scope, params: 't' });
  expect(scope.getState($removed)).toEqual(['first', 'second']);
  expect(scope.getState($active)).toBeNull();
});

test.each([null, 'b'])(
  'local and external task bindings keep the same selection when parent deletion selects %s',
  async next => {
    const Projects = model(({ created, deleted }) => {
      const Tasks = model(({ id, deleted }) => ({
        title: createStore(id),
        closed: deleted.map(() => id),
      }));
      const $id = createStore<string | null>('a').on(deleted, () => next);
      const task = Tasks.instances.at($id);
      sample({
        clock: created,
        fn: () => [{ id: 'a' }, { id: 'b' }],
        target: Tasks.instances.create,
      });
      return {
        Tasks,
        selectedId: $id,
        closed: task.outputs.closed.map(id => id),
        removed: task.instance.deleted.map(row => row.title),
      };
    });
    const project = Projects.instances.at('p');
    const task = project.instance.models.Tasks.instances.at(
      project.instance.$state.map(row => row?.selectedId ?? null),
    );
    const $local = createStore<string[]>([])
      .on(project.outputs.closed, (log, id) => [...log, 'closed ' + id])
      .on(project.outputs.removed, (log, id) => [...log, 'deleted ' + id]);
    const $external = createStore<string[]>([])
      .on(task.outputs.closed, (log, id) => [...log, 'closed ' + id])
      .on(task.instance.deleted, (log, row) => [
        ...log,
        'deleted ' + row.title,
      ]);
    const scope = fork();
    await allSettled(Projects.instances.create, { scope, params: { id: 'p' } });
    await allSettled(Projects.instances.delete, { scope, params: 'p' });
    expect(scope.getState($external)).toEqual(['closed a', 'deleted a']);
    expect(scope.getState($local)).toEqual(scope.getState($external));
  },
);

test.each(['selection', 'tasks'])(
  'a sibling can supply the selected id during a cascade with %s declared first',
  async first => {
    const Projects = model(({ created }) => {
      const selection = () => model(() => ({}));
      const tasks = () => model(({ id }) => ({ title: createStore(id) }));
      const { Selection, Tasks } =
        first === 'selection'
          ? { Selection: selection(), Tasks: tasks() }
          : { Tasks: tasks(), Selection: selection() };
      const $id = Selection.instances.$ids.map(ids => ids[0] ?? null);
      const task = Tasks.instances.at($id);
      sample({
        clock: created,
        fn: () => ({ id: 'a' }),
        target: [Selection.instances.create, Tasks.instances.create],
      });
      return { removed: task.instance.deleted.map(row => row.title) };
    });
    const $removed = createStore<string[]>([]).on(
      Projects.outputs.removed,
      (log, { payload }) => [...log, payload],
    );
    const scope = fork();
    await allSettled(Projects.instances.create, { scope, params: { id: 'p' } });
    await allSettled(Projects.instances.delete, { scope, params: 'p' });
    expect(scope.getState($removed)).toEqual(['a']);
  },
);

test.each([
  ['selector', 'x'],
  ['x', 'selector'],
])(
  'deleting %s and %s together still delivers the captured deletion',
  async (first, second) => {
    let $selected!: Store<string>;
    const Rows = model(({ id, deleted, created }) => {
      const $pick = createStore('x');
      if (id === 'selector') $selected = $pick;
      const Tasks = model(({ deleted }) => ({
        closed: deleted.map(() => id),
      }));
      sample({
        clock: created,
        fn: () => ({ id: 't' }),
        target: Tasks.instances.create,
      });
      return { Tasks, closed: deleted.map(() => id) };
    });
    const scope = fork();
    const entries = [{ id: 'selector' }, { id: 'x' }];
    await allSettled(Rows.instances.create, { scope, params: entries });
    const row = Rows.instances.at($selected);
    const task = row.instance.models.Tasks.instances.at('t');
    const $log = createStore<string[]>([])
      .on(row.outputs.closed, (log, id) => [...log, 'row ' + id])
      .on(row.instance.deleted, log => [...log, 'deleted'])
      .on(task.outputs.closed, (log, id) => [...log, 'task ' + id])
      .on(task.instance.deleted, log => [...log, 'task deleted']);
    await allSettled(Rows.instances.delete, { scope, params: [first, second] });
    expect(scope.getState($log)).toEqual([
      'row x',
      'task x',
      'task deleted',
      'deleted',
    ]);
    await allSettled(Rows.instances.create, { scope, params: { id: 'x' } });
    await allSettled(row.instance.delete, { scope });
    expect(scope.getState(Rows.instances.$ids)).toEqual(['x']);
    await allSettled(Rows.instances.delete, { scope, params: 'x' });
    expect(scope.getState($log)).toHaveLength(4);
  },
);

test('a batch captures the selection in every project before the first abort', async () => {
  const cancelled = createEvent<Event>();
  const $id = createStore('a').on(cancelled, () => 'b');
  const Projects = model(({ created, $signal }) => {
    const Tasks = model(({ id }) => ({ title: createStore(id) }));
    const task = Tasks.instances.at($id);
    const listenFx = attach({
      source: $signal,
      effect: signal => {
        signal.addEventListener('abort', scopeBind(cancelled), { once: true });
      },
    });
    sample({ clock: created, target: listenFx });
    sample({
      clock: created,
      fn: () => [{ id: 'a' }, { id: 'b' }],
      target: Tasks.instances.create,
    });
    return { removed: task.instance.deleted.map(row => row.title) };
  });
  const $removed = createStore<string[]>([]).on(
    Projects.outputs.removed,
    (log, { id, payload }) => [...log, id + '/' + payload],
  );
  const scope = fork();
  await allSettled(Projects.instances.create, {
    scope,
    params: [{ id: 'p' }, { id: 'q' }],
  });
  await allSettled(Projects.instances.delete, { scope, params: ['p', 'q'] });
  expect(scope.getState($id)).toBe('b');
  expect(scope.getState($removed)).toEqual(['p/a', 'q/a']);
});

test('an abort cannot restart deletion in another closing project', async () => {
  const cancelled = createEvent<Event>();
  const Projects = model(({ created, $signal }) => {
    const Tasks = model(({ id }) => ({ title: createStore(id) }));
    const first = Tasks.instances.at(
      Tasks.instances.$ids.map(ids => ids[0] ?? null),
    );
    const listenFx = attach({
      source: $signal,
      effect: signal => {
        signal.addEventListener('abort', scopeBind(cancelled), { once: true });
      },
    });
    sample({ clock: created, target: listenFx });
    sample({
      clock: created,
      fn: () => [{ id: 'a' }, { id: 'b' }],
      target: Tasks.instances.create,
    });
    sample({ clock: cancelled, fn: () => 'b', target: Tasks.instances.delete });
    return { Tasks, removed: first.instance.deleted.map(row => row.title) };
  });
  const $removed = createStore<string[]>([]).on(
    Projects.outputs.removed,
    (log, { id, payload }) => [...log, id + '/' + payload],
  );
  const second = Projects.instances.at('q').instance.models.Tasks.instances;
  const $children = createStore<string[]>([]).on(
    second.deleted,
    (log, { id }) => [...log, id],
  );
  const survivor = Projects.instances.at('r').instance.models.Tasks.instances;
  const scope = fork();
  await allSettled(Projects.instances.create, {
    scope,
    params: [{ id: 'p' }, { id: 'q' }, { id: 'r' }],
  });
  await allSettled(Projects.instances.delete, { scope, params: ['p', 'q'] });
  expect(scope.getState($removed)).toEqual(['p/a', 'q/a']);
  expect(scope.getState($children)).toEqual(['a', 'b']);
  expect(scope.getState(survivor.$ids)).toEqual(['a']);
});

test('a nested spawn reports deletion to the binding selected during the run', async () => {
  const Projects = model(() => ({
    Jobs: model(({ id }) => ({
      name: createStore(id),
      runFx: createEffect(() => 'done'),
    })),
  }));
  const Jobs = Projects.instances.at('p').instance.models.Jobs;
  const runFx = spawn(Jobs.runFx, { key: () => 'export' });
  const job = Jobs.instances.at(Jobs.instances.$ids.map(ids => ids[0] ?? null));
  const $deleted = createStore('').on(
    job.instance.deleted,
    (_, row) => row.name,
  );
  const scope = fork();
  await allSettled(Projects.instances.create, { scope, params: { id: 'p' } });
  await allSettled(runFx, { scope, params: undefined });
  expect(scope.getState($deleted)).toBe('export');
  expect(scope.getState(job.instance.$state)).toBeNull();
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
  const a = Projects.instances.at('a').instance.models.Tasks;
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
  const Visible = Projects.instances.at('a').instance.models.Visible;
  Visible.instances.at('visible').outputs.bye.watch(() => log.push('bye'));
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
    const Payments = model(() => ({ payFx: createEffect(async () => true) }));
    return { Payments };
  });
  const Payments = Placements.instances.at('order').instance.models.Payments;
  const payFx = spawn(Payments.payFx, {
    key: () => 'card',
  });
  const scope = fork();
  scopeBind(Placements.instances.create, { scope })({ id: 'order' });
  const pending = scopeBind(payFx, { scope })(undefined);
  expect(scope.getState(Payments.instances.$ids)).toEqual(['card']);
  scopeBind(Placements.instances.delete, { scope })('order');
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await allSettled(scope);
  expect(scope.getState(Payments.instances.$ids)).toEqual([]);
});

test('parent projections and child membership change together', () => {
  const Projects = projects();
  const project = Projects.instances.at('a');
  const Tasks = project.instance.models.Tasks;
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
    .instance.models.Projects.instances.at('p')
    .instance.models.Tasks.instances.at('t');
  const server = fork();
  scopeBind(Groups.instances.create, { scope: server })({ id: 'g' });
  const client = fork({
    values: JSON.parse(JSON.stringify(serialize(server))),
  });
  const seen: string[] = [];
  task.outputs.renamed.watch(value => seen.push(value));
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
  const item = Groups.instances
    .at('good')
    .instance.models.Items.instances.at('i');
  const run = Reflect.get(item.outputs, 'run');
  Groups.instances.create([{ id: 'good' }, { id: 'bad' }]);
  failed = false;
  Groups.instances.create({ id: 'good' });
  expect(item.instance.$state.getState()).toEqual({});
  expect(is.targetable(run)).toBe(false);
  Groups.instances.delete('good');
});

test('deleting the parent on child creation cancels the queued child effect', async () => {
  const calls: string[] = [];
  const Projects = model(() => ({
    Tasks: model(() => ({
      runFx: createEffect((input: string) => {
        calls.push(input);
      }),
    })),
  }));
  const Tasks = Projects.instances.at('p').instance.models.Tasks;
  const runFx = spawn(Tasks.runFx);
  sample({
    clock: Tasks.instances.created,
    fn: () => 'p',
    target: Projects.instances.delete,
  });
  const scope = fork();
  await allSettled(Projects.instances.create, { scope, params: { id: 'p' } });
  expect(await allSettled(runFx, { scope, params: 'cancel' })).toMatchObject({
    status: 'fail',
    value: { name: 'AbortError' },
  });
  expect(calls).toEqual([]);
  expect(scope.getState(Projects.instances.$ids)).toEqual([]);
});

test('nested commands named like event members can be wired before creation', async () => {
  const Projects = model(() => {
    const Tasks = model(() => {
      const map = createEvent<string>();
      const filter = createEvent<string>();
      const watch = createEvent<string>();
      const name = createEvent<string>();
      const $values = createStore<string[]>([]).on(
        [map, filter, watch, name],
        (values, value) => [...values, value],
      );
      return {
        map,
        filter,
        watch,
        name,
        filterMap: map.map(value => value),
        values: $values,
      };
    });
    return { Tasks };
  });
  const Tasks = Projects.instances.at('p').instance.models.Tasks;
  const keys = ['map', 'filter', 'watch', 'name'] as const;
  const commands = keys.map(key => Tasks[key]);
  const mapped = Tasks.outputs.filterMap;
  const $seen = createStore<string[]>([]).on(mapped, (acc, { payload }) => [
    ...acc,
    payload,
  ]);
  const start = createEvent();
  for (const [index, command] of commands.entries()) {
    sample({
      clock: start,
      fn: () => ({ id: 't', payload: keys[index]! }),
      target: command,
    });
  }
  const scope = fork();
  await allSettled(Projects.instances.create, { scope, params: { id: 'p' } });
  await allSettled(Tasks.instances.create, { scope, params: { id: 't' } });
  await allSettled(start, { scope });
  expect(scope.getState(Tasks.instances.$state).t?.values).toEqual(keys);
  keys.forEach((key, index) => expect(Tasks[key]).toBe(commands[index]));
  expect(is.targetable(mapped)).toBe(false);
  await allSettled(Tasks.map, {
    scope,
    params: { id: 't', payload: 'direct' },
  });
  expect(scope.getState($seen)).toEqual(['map', 'direct']);
});

test.each(['apply', 'bind', 'call', 'constructor'] as const)(
  'an early %s command activates the saved child on its first direct call',
  async key => {
    function projects() {
      return model(
        () => ({
          Tasks: model(() => {
            const edit = createEvent();
            return {
              apply: edit,
              bind: edit,
              call: edit,
              constructor: edit,
              count: createStore(0).on(edit, n => n + 1),
            };
          }),
        }),
        { name: 'projects' },
      ).instances;
    }
    const parents = projects();
    const server = fork();
    await allSettled(parents.create, { scope: server, params: { id: 'p' } });
    await allSettled(parents.at('p').instance.models.Tasks.instances.create, {
      scope: server,
      params: { id: 't' },
    });
    const values = JSON.parse(JSON.stringify(serialize(server)));
    for (const detached of [false, true]) {
      const tasks = projects().at('p').instance.models.Tasks;
      const scope = fork({ values });
      if (detached) scopeBind(tasks[key], { scope })({ id: 't' });
      else scopeBind(() => tasks[key]({ id: 't' }), { scope })();
      expect(scope.getState(tasks.instances.$state).t?.count).toBe(1);
    }
  },
);

test.each(['apply', 'bind', 'call', 'constructor'] as const)(
  'an observed child %s command reports an attempt before creation',
  async key => {
    const parents = model(() => ({
      Tasks: model(() => {
        const edit = createEvent();
        return { apply: edit, bind: edit, call: edit, constructor: edit };
      }),
    })).instances;
    const tasks = parents.at('p').instance.models.Tasks;
    const $attempts = createStore(0).on(tasks[key], n => n + 1);
    const scope = fork();
    scopeBind(() => tasks[key]({ id: 't' }), { scope })();
    await allSettled(scope);
    expect(scope.getState($attempts)).toBe(1);
    expect(scope.getState(parents.$ids)).toEqual([]);
  },
);

test('an early event exposes the native constructor prototype', async () => {
  const parents = model(() => ({ edit: createEvent<string>() })).instances;
  const { edit } = parents.at('p');
  const constructor = edit.constructor;
  expect(constructor.prototype).toBe(Function.prototype);
  expect('prototype' in constructor).toBe(true);
  const scope = fork();
  await allSettled(parents.create, { scope, params: { id: 'p' } });
  expect(constructor.prototype).toBe(edit.constructor.prototype);
});

test.each([{ receiver: { id: 'a' } }, { receiver: [] }])(
  'early event methods keep their JavaScript receiver $receiver',
  async ({ receiver }) => {
    const scope = fork();
    const parents = model(() => {
      const edit = createEvent<string>();
      return { edit, value: createStore('').on(edit, (_, value) => value) };
    }).instances;
    const edit: (value: string) => void = parents.at('p').edit;
    const bound = edit.bind(receiver, 'bound');
    const unbound = edit.bind(receiver);
    const { call, apply } = edit;
    expect(typeof bound).toBe('function');
    await allSettled(parents.create, { scope, params: { id: 'p' } });
    scopeBind(bound, { scope })();
    expect(scope.getState(parents.$state).p?.value).toBe('bound');
    scopeBind(unbound, { scope })('later');
    expect(scope.getState(parents.$state).p?.value).toBe('later');
    scopeBind(() => Reflect.apply(call, edit, [receiver, 'called']), {
      scope,
    })();
    expect(scope.getState(parents.$state).p?.value).toBe('called');
    scopeBind(() => Reflect.apply(apply, edit, [receiver, ['applied']]), {
      scope,
    })();
    expect(scope.getState(parents.$state).p?.value).toBe('applied');
  },
);

test('early bound events keep their operators and a nested effect can be named map', async () => {
  const Projects = model(() => {
    const Tasks = model(() => ({ map: createEffect((n: number) => n + 1) }));
    return { Tasks, edit: createEvent<number>() };
  });
  const project = Projects.instances.at('p');
  const even = project.edit.filter({ fn: n => n % 2 === 0 });
  const $last = createStore(0).on(
    project.edit.map(n => n + 1),
    (_, n) => n,
  );
  const seen: number[] = [];
  const stop = even.watch(n => seen.push(n));
  const mapFx = spawn(project.instance.models.Tasks.map);
  const scope = fork();
  await allSettled(Projects.instances.create, { scope, params: { id: 'p' } });
  await allSettled(project.edit, { scope, params: 2 });
  expect(scope.getState($last)).toBe(3);
  expect(seen).toEqual([2]);
  stop();
  expect(await allSettled(mapFx, { scope, params: 5 })).toEqual({
    status: 'done',
    value: 6,
  });
});

test.each(['projected', 'local'])(
  'a child cannot run without its owner in a different fork (%s)',
  async mode => {
    const makeChild = () => model(() => ({ runFx: createEffect(() => 42) }));
    let child!: ReturnType<typeof makeChild>;
    const parents = model(() => {
      child = makeChild();
      return { Child: child };
    }).instances;
    const owner = fork();
    const other = fork();
    await allSettled(parents.create, { scope: owner, params: { id: 'p' } });
    const tasks =
      mode === 'local' ? child : parents.at('p').instance.models.Child;
    const runFx = spawn(tasks.runFx);
    const rows = tasks.instances;
    const aborted = { status: 'fail', value: { name: 'AbortError' } };
    await allSettled(rows.create, { scope: other, params: { id: 'c' } });
    expect(other.getState(rows.$ids)).toEqual([]);
    expect(
      await allSettled(rows.addFx, { scope: other, params: {} }),
    ).toMatchObject(aborted);
    expect(await allSettled(rows.addFx, { scope: owner, params: {} })).toEqual({
      status: 'done',
      value: ['model-1'],
    });
    await allSettled(parents.delete, { scope: owner, params: 'p' });
    expect(
      await allSettled(runFx, { scope: other, params: undefined }),
    ).toMatchObject(aborted);
  },
);

const childCommandNames = [
  'kind',
  'id',
  'sid',
  'shortName',
  'targetable',
  'compositeName',
  'defaultConfig',
  'graphite',
  'apply',
  'call',
  'bind',
  'constructor',
] as const;

for (const mode of ['direct', 'after a unit check']) {
  test.each(childCommandNames)(
    `a nested command called %s can be wired before creation (${mode})`,
    async key => {
      const parents = model(() => ({
        Tasks: model(() => {
          const change = createEvent<string>();
          return {
            kind: change,
            id: change,
            sid: change,
            shortName: change,
            targetable: change,
            compositeName: change,
            defaultConfig: change,
            graphite: change,
            apply: change,
            call: change,
            bind: change,
            constructor: change,
            values: createStore<string[]>([]).on(change, (values, x) => [
              ...values,
              x,
            ]),
          };
        }),
      })).instances;
      const tasks = parents.at('p').instance.models.Tasks;
      if (mode === 'after a unit check') {
        is.unit(tasks);
        void tasks.instances;
      }
      const command = tasks[key];
      const start = createEvent();
      sample({
        clock: start,
        fn: () => ({ id: 't', payload: 'seen' }),
        target: command,
      });
      const scope = fork();
      await allSettled(parents.create, { scope, params: { id: 'p' } });
      await allSettled(tasks.instances.create, { scope, params: { id: 't' } });
      expect(command).toBe(tasks[key]);
      await allSettled(start, { scope });
      expect(scope.getState(tasks.instances.$state).t?.values).toEqual([
        'seen',
      ]);
    },
  );
}

test.each(['array', 'node'])(
  'a scoped watch follows an unresolved command before and after creation (%s)',
  async mode => {
    const parents = model(() => ({ edit: createEvent<string>() })).instances;
    const edit = parents.at('p').edit;
    const start = createEvent<string>();
    if (mode === 'node') createNode({ parent: [start], child: [edit] });
    const scope = fork();
    const seen: string[] = [];
    const stop = createWatch({
      unit: mode === 'array' ? [edit] : edit,
      scope,
      fn: value => seen.push(value),
    });
    const target = mode === 'node' ? start : edit;
    launch({ target, scope, params: 'before' });
    await allSettled(parents.create, { scope, params: { id: 'p' } });
    launch({ target, scope: fork(), params: 'other' });
    launch({ target, scope, params: 'after' });
    stop();
    expect(seen).toEqual(['before', 'after']);
  },
);

test('a direct graph launch still activates an unresolved event', async () => {
  const parents = model(
    () => {
      const edit = createEvent<string>();
      return { edit, value: createStore('').on(edit, (_, value) => value) };
    },
    { name: 'projects' },
  ).instances;
  const edit = parents.at('p').edit;
  const scope = fork({
    values: {
      projects: {
        ids: ['p'],
        instances: { p: { state: { value: 'old' }, private: {} } },
      },
    },
  });
  launch({ target: edit, scope, params: 'updated' });
  await allSettled(scope);
  expect(scope.getState(parents.$state).p?.value).toBe('updated');
});

test('Effector can use a bound event before the interface is known', async () => {
  const parents = model(() => ({ edit: createEvent<string>() })).instances;
  const { edit } = parents.at('p');
  expect(is.event(edit)).toBe(true);
  expect(is.targetable(edit)).toBe(true);
  const $seen = createStore('').on(sample({ clock: edit }), (_, text) => text);
  const scope = fork();
  await allSettled(edit, { scope, params: 'attempt' });
  expect(scope.getState($seen)).toBe('attempt');
});

test('reading instances identifies a nested model after a unit check', async () => {
  const parents = model(() => ({
    Tasks: model(() => ({ id: createEvent<string>() })),
  })).instances;
  const tasks = parents.at('p').instance.models.Tasks;
  is.unit(tasks);
  const rows = tasks.instances;
  const id = tasks.id;
  const scope = fork();
  await allSettled(parents.create, { scope, params: { id: 'p' } });
  await allSettled(rows.create, { scope, params: { id: 't' } });
  expect(id).toBe(tasks.id);
});

test('probing an unresolved property does not prevent an early event launch', async () => {
  const parents = model(() => ({ edit: createEvent<string>() })).instances;
  const { edit } = parents.at('p');
  void edit.kind;
  expect(is.event(edit)).toBe(true);
  await allSettled(edit, { scope: fork(), params: 'attempt' });
});
