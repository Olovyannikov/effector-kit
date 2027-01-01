import {
  allSettled,
  combine,
  createEvent,
  createStore,
  createEffect,
  fork,
  sample,
  scopeBind,
  serialize,
} from 'effector';
import { expect, test, vi } from 'vitest';
import {
  model,
  spawn,
  KeyTakenError,
  type Context,
  type Model,
} from '../../lib';

test('Notes restores source stores, codecs and private changes without repeating the save', async () => {
  let saves = 0;
  let builds = 0;
  const Notes = model(
    ({ created, restored }: Context<string>) => {
      builds++;
      const edit = createEvent<string>();
      const touch = createEvent<number>();
      const $title = createStore('')
        .on(created, (_, v) => v)
        .on(edit, (_, v) => v);
      const $timestamp = createStore(new Date(0), {
        sid: 'date',
        serialize: {
          write: value => value.toISOString(),
          read: raw => new Date(String(raw)),
        },
      }).on(touch, (_, v) => new Date(v));
      const $draft = createStore('', { serialize: 'ignore' }).on(
        edit,
        (_, v) => v,
      );
      const $ready = createStore(false, { serialize: 'ignore' }).on(
        restored,
        () => true,
      );
      const saveFx = createEffect(() => {
        saves++;
        return 'server-id';
      });
      const $serverId = createStore('').on(saveFx.doneData, (_, id) => id);
      sample({ clock: created, fn: () => undefined, target: saveFx });
      return {
        title: $title,
        upper: $title.map(title => title.toUpperCase()),
        draft: $draft,
        date: $timestamp.map(date => date.getTime()),
        serverId: $serverId,
        ready: $ready,
        edit,
        touch,
      };
    },
    { name: 'notes' },
  );
  const { $ids, $state, create, activate, at } = Notes.instances;
  const note = at('a');
  const scope = fork();
  await allSettled(create, { scope, params: { id: 'a', payload: 'first' } });
  await allSettled(note.edit, { scope, params: 'final' });
  await allSettled(note.touch, { scope, params: 1000 });
  const data = JSON.parse(JSON.stringify(serialize(scope)));
  expect(data).toEqual({
    notes: {
      ids: ['a'],
      instances: {
        a: {
          state: { title: 'final', serverId: 'server-id' },
          private: { date: '1970-01-01T00:00:01.000Z' },
        },
      },
    },
  });
  const client = fork({ values: data });
  expect(client.getState($ids)).toEqual([]);
  expect(client.getState($state)).toEqual({});
  expect(client.getState(note.instance.$state)).toBeNull();
  expect(builds).toBe(1);
  const log: string[] = [];
  note.instance.created.watch(() => log.push('created'));
  note.instance.restored.watch(row => log.push(row.title));
  await allSettled(create, {
    scope: client,
    params: { id: 'a', payload: 'ignored' },
  });
  await allSettled(activate, { scope: client });
  expect(builds).toBe(2);
  expect(saves).toBe(1);
  expect(log).toEqual(['final']);
  expect(client.getState(note.instance.$state)).toEqual({
    title: 'final',
    upper: 'FINAL',
    draft: '',
    date: 1000,
    serverId: 'server-id',
    ready: true,
  });
  await allSettled(note.edit, { scope: client, params: 'client' });
  expect(scope.getState(note.instance.$state)?.title).toBe('final');
});

test('bad nested data remains retryable, restores bottom up, and preserves original order', () => {
  let allow = false;
  const log: string[] = [];
  const Projects = model(
    ({ restored, id }) => {
      const Tasks = model(({ restored }) => {
        const $title = createStore('', {
          serialize: {
            read: value => {
              if (!allow && value === 'bad') throw Error('decode');
              return String(value);
            },
            write: v => v,
          },
        });
        restored.watch(() => log.push('child ' + id));
        return { title: $title };
      });
      restored.watch(() => log.push('parent ' + id));
      return { Tasks };
    },
    { name: 'projects' },
  );
  const row = (title: string) => ({
    state: {},
    private: {},
    children: {
      Tasks: {
        ids: ['t'],
        instances: { t: { state: { title }, private: {} } },
      },
    },
  });
  const values = {
    projects: {
      ids: ['a', 'b', 'c'],
      instances: { a: row('A'), b: row('bad'), c: row('C') },
    },
  };
  const scope = fork({ values });
  const { $ids, activate, restoreFailed, at } = Projects.instances;
  const changes: string[][] = [];
  $ids.updates.watch(ids => changes.push(ids));
  const failures: unknown[] = [];
  restoreFailed.watch(({ id, path }) => failures.push({ id, path }));
  const resume = scopeBind(activate, { scope });
  resume();
  expect(changes).toEqual([['a', 'c']]);
  expect(log).toEqual(['child a', 'parent a', 'child c', 'parent c']);
  expect(failures).toEqual([{ id: 'b', path: [{ model: 'Tasks', id: 't' }] }]);
  expect(serialize(scope)).toEqual(values);
  allow = true;
  resume();
  expect(scope.getState($ids)).toEqual(['a', 'b', 'c']);
  expect(
    scope.getState(at('b').instance.models.Tasks.instances.$state),
  ).toEqual({
    t: { title: 'bad' },
  });
  expect(log.slice(4)).toEqual(['child b', 'parent b']);
});

type Create = Model<void, object>['instances']['create'];

async function projectClient(
  createProject: Create,
  createReader: Create,
  createTasks: Create,
  ids: string[],
) {
  const scope = fork();
  await allSettled(createProject, { scope, params: { id: 'p' } });
  await allSettled(createReader, { scope, params: { id: 'r' } });
  await allSettled(createTasks, { scope, params: ids.map(id => ({ id })) });
  return fork({ values: serialize(scope) });
}

test.each(['activate', 'reset', 'command', 'create', 'after commit'])(
  'a failed sibling activation rolls back the root until retry (%s)',
  async mode => {
    const tick = createEvent();
    const error = Error('decode');
    let attempts = 0;
    const resumed = vi.fn();
    const projects = model(
      ({ restored }) => {
        const Reader = model(({ restored }) => {
          if (mode === 'command')
            sample({
              clock: restored,
              fn: () => ({ id: 't' }),
              target: Tasks.run,
            });
          else if (mode === 'create')
            sample({
              clock: restored,
              fn: () => ({ id: 't' }),
              target: Tasks.instances.create,
            });
          else if (mode === 'reset')
            sample({ clock: restored, target: Tasks.instances.resetAll });
          else if (mode === 'activate')
            sample({ clock: restored, target: Tasks.instances.activate });
          return {};
        });
        const Tasks = model(() => ({
          run: createEvent(),
          value: createStore(7, {
            serialize: {
              write: value => value,
              read: raw => {
                if (++attempts === 1) throw error;
                return Number(raw);
              },
            },
          }),
        }));
        if (mode === 'after commit')
          sample({
            clock: Reader.instances.restored,
            target: Tasks.instances.activate,
          });
        restored.watch(resumed);
        return { Reader, Tasks, count: createStore(0).on(tick, n => n + 1) };
      },
      { name: 'projects' },
    ).instances;
    const project = projects.at('p');
    const scope = await projectClient(
      projects.create,
      project.instance.models.Reader.instances.create,
      project.instance.models.Tasks.instances.create,
      ['t'],
    );
    const failed = vi.fn();
    const published = vi.fn();
    projects.restoreFailed.watch(failed);
    projects.restored.watch(published);
    await allSettled(projects.activate, { scope });
    expect(attempts).toBe(1);
    expect(resumed).not.toHaveBeenCalled();
    expect(published).not.toHaveBeenCalled();
    expect(failed).toHaveBeenCalledExactlyOnceWith({
      id: 'p',
      path: [{ model: 'Tasks', id: 't' }],
      error,
    });
    expect(scope.getState(projects.$ids)).toEqual([]);
    await allSettled(projects.activate, { scope });
    await allSettled(tick, { scope });
    expect(attempts).toBe(2);
    expect(published).toHaveBeenCalledTimes(1);
    expect(scope.getState(projects.$state)).toEqual({ p: { count: 1 } });
    expect(
      scope.getState(project.instance.models.Tasks.instances.$state),
    ).toEqual({
      t: { value: 7 },
    });
  },
);

test.each([
  'automatic',
  'activate',
  'command',
  'reset',
  'remove earlier',
  'during commit',
])(
  'nested activation publishes only surviving tasks after a sibling deletion (%s)',
  async mode => {
    const built: string[] = [];
    const projects = model(
      () => {
        const Reader = model(({ restored }) => {
          if (mode === 'command')
            sample({
              clock: restored,
              fn: () => ({ id: ['a', 'b'] }),
              target: Tasks.run,
            });
          else if (mode === 'reset')
            sample({ clock: restored, target: Tasks.instances.resetAll });
          else if (mode !== 'automatic')
            sample({ clock: restored, target: Tasks.instances.activate });
          return {};
        });
        const Tasks = model(({ id, restored }) => {
          built.push(id);
          if (
            mode !== 'during commit' &&
            id === (mode === 'remove earlier' ? 'b' : 'a')
          )
            sample({
              clock: restored,
              fn: () => (id === 'a' ? 'b' : 'a'),
              target: Tasks.instances.delete,
            });
          return { run: createEvent(), value: createStore(id) };
        });
        if (mode === 'during commit')
          sample({
            clock: Tasks.instances.restored,
            filter: ({ id }) => id === 'a',
            fn: () => 'b',
            target: Tasks.instances.delete,
          });
        return { Reader, Tasks };
      },
      { name: 'projects' },
    ).instances;
    const project = projects.at('p');
    const tasks = project.instance.models.Tasks.instances;
    const scope = await projectClient(
      projects.create,
      project.instance.models.Reader.instances.create,
      tasks.create,
      ['a', 'b'],
    );
    built.length = 0;
    const restored: string[] = [];
    tasks.restored.watch(({ id }) => restored.push(id));
    await allSettled(projects.activate, { scope });
    const kept = mode === 'remove earlier' ? 'b' : 'a';
    expect(scope.getState(tasks.$state)).toEqual({ [kept]: { value: kept } });
    expect(scope.getState(tasks.$ids)).toEqual([kept]);
    expect(restored).toEqual([kept]);
    expect(built).toEqual(
      mode === 'remove earlier' || mode === 'during commit'
        ? ['a', 'b']
        : ['a'],
    );
  },
);

test.each(['command', 'reset'])(
  'a failed nested activation blocks %s for already restored siblings until retry',
  async mode => {
    const rows = model({ value: 0 }).instances;
    const calls: string[] = [];
    let fail = true;
    const projects = model(
      () => {
        const Reader = model(({ restored }) => {
          sample({
            clock: restored,
            fn: () => ({ id: 'a' }),
            target: Tasks.instances.create,
          });
          if (mode === 'reset')
            sample({ clock: restored, target: Tasks.instances.resetAll });
          else
            sample({
              clock: restored,
              fn: () => ({ id: ['a', 'b'] }),
              target: Tasks.run,
            });
          return {};
        });
        const Tasks = model(({ id, reset }) => {
          const run = createEvent();
          const clock = mode === 'reset' ? reset : run;
          clock.watch(() => calls.push(id));
          sample({ clock, fn: () => 'x', target: rows.delete });
          const $value = createStore(1, {
            serialize: {
              write: n => n,
              read: n => {
                if (id === 'b' && fail) throw Error('decode');
                return Number(n);
              },
            },
          });
          return { run, value: $value };
        });
        return { Reader, Tasks };
      },
      { name: 'projects' },
    ).instances;
    const project = projects.at('p');
    const scope = await projectClient(
      projects.create,
      project.instance.models.Reader.instances.create,
      project.instance.models.Tasks.instances.create,
      ['a', 'b'],
    );
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    await allSettled(projects.activate, { scope });
    expect(scope.getState(projects.$ids)).toEqual([]);
    expect(scope.getState(rows.$ids)).toEqual(['x']);
    expect(calls).toEqual([]);
    fail = false;
    await allSettled(projects.activate, { scope });
    expect(scope.getState(projects.$ids)).toEqual(['p']);
    expect(scope.getState(rows.$ids)).toEqual([]);
    expect(calls).toEqual(['a', 'b']);
  },
);

test('a cold id is reserved for spawn and deletes without construction or lifecycle events', async () => {
  let builds = 0;
  const Rows = model(
    () => {
      builds++;
      return { n: createStore(0), runFx: createEffect(() => 1) };
    },
    { name: 'rows' },
  );
  const scope = fork({
    values: {
      rows: { ids: ['a'], instances: { a: { state: { n: 2 }, private: {} } } },
    },
  });
  const fx = spawn(Rows.runFx, { key: () => 'a' });
  const log: string[] = [];
  Rows.instances.deleted.watch(() => log.push('deleted'));
  await expect(scopeBind(fx, { scope })(undefined)).rejects.toBeInstanceOf(
    KeyTakenError,
  );
  await allSettled(Rows.instances.delete, { scope, params: 'a' });
  expect(builds).toBe(0);
  expect(log).toEqual([]);
  expect(serialize(scope)).toEqual({ rows: { ids: [], instances: {} } });
  await allSettled(Rows.instances.create, { scope, params: { id: 'a' } });
  expect(scope.getState(Rows.instances.$state)).toEqual({ a: { n: 0 } });
});

test('transient runs and ignored models stay out of the snapshot', async () => {
  let finish!: () => void;
  const Runs = model(
    () => ({
      runFx: createEffect(
        () =>
          new Promise<void>(resolve => {
            finish = resolve;
          }),
      ),
    }),
    { name: 'runs' },
  );
  const Ignored = model(() => ({ n: createStore(1, { sid: 'ignore-me' }) }), {
    name: 'ignored',
    serialize: 'ignore',
  });
  const runFx = spawn(Runs.runFx, {
    key: () => 'temporary',
  });
  const scope = fork();
  scopeBind(Ignored.instances.create, { scope })({ id: 'ignored' });
  const result = scopeBind(runFx, { scope })(undefined);
  expect(serialize(scope)).toEqual({});
  scopeBind(Runs.instances.create, { scope })({ id: 'permanent' });
  expect(serialize(scope)).toEqual({
    runs: {
      ids: ['permanent'],
      instances: { permanent: { state: {}, private: {} } },
    },
  });
  finish();
  await result;
});

test('a failed explicit batch keeps saved rows cold and rolls back fresh siblings', () => {
  const Rows = model(
    () => ({
      n: createStore(1, {
        serialize: {
          write: v => v,
          read: () => {
            throw Error('broken');
          },
        },
      }),
    }),
    { name: 'rows' },
  );
  const scope = fork({
    values: {
      rows: { ids: ['a'], instances: { a: { state: { n: 2 }, private: {} } } },
    },
  });
  const onRestored = vi.fn();
  const onFailed = vi.fn();
  Rows.instances.restored.watch(onRestored);
  Rows.instances.restoreFailed.watch(onFailed);
  scopeBind(Rows.instances.create, { scope })([{ id: 'fresh' }, { id: 'a' }]);
  expect(scope.getState(Rows.instances.$ids)).toEqual([]);
  expect(onRestored).not.toHaveBeenCalled();
  expect(onFailed).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'a', path: [] }),
  );
  expect(serialize(scope)).toMatchObject({ rows: { ids: ['a'] } });
});

test('restored derivations use decoded inputs and a private-only update survives a round trip', () => {
  const Rows = model(
    () => {
      const change = createEvent<number>();
      const hidden = createEvent<number>();
      const reveal = createEvent();
      const $n = createStore(0).on(change, (_, v) => v);
      const $private = createStore(1, { sid: 'private' }).on(
        hidden,
        (_, v) => v,
      );
      const $revealed = createStore(0, { serialize: 'ignore' });
      sample({ clock: reveal, source: $private, target: $revealed });
      return {
        n: $n,
        twice: $n.map(n => n * 2).map(n => n + 1),
        revealed: $revealed,
        change,
        hidden,
        reveal,
      };
    },
    { name: 'nested-maps' },
  );
  const server = fork();
  const id = '__proto__';
  scopeBind(Rows.instances.create, { scope: server })({ id });
  scopeBind(Rows.change, { scope: server })({ id, payload: 3 });
  scopeBind(Rows.hidden, { scope: server })({ id, payload: 7 });
  const client = fork({
    values: JSON.parse(JSON.stringify(serialize(server))),
  });
  scopeBind(Rows.reveal, { scope: client })({ id });
  expect(client.getState(Rows.instances.$state)[id]).toEqual({
    n: 3,
    twice: 7,
    revealed: 7,
  });
});

test('same id in two restored forks retains its own data across deletion and reserialization', () => {
  const Rows = model(
    () => {
      const edit = createEvent<string>();
      const $title = createStore('').on(edit, (_, v) => v);
      return { title: $title, edit };
    },
    { name: 'rows' },
  );
  const seed = (title: string) =>
    fork({
      values: {
        rows: {
          ids: ['a'],
          instances: { a: { state: { title }, private: {} } },
        },
      },
    });
  const a = seed('A'),
    b = seed('B');
  for (const scope of [a, b]) scopeBind(Rows.instances.activate, { scope })();
  scopeBind(Rows.instances.delete, { scope: a })('a');
  expect(b.getState(Rows.instances.$state).a?.title).toBe('B');
  expect(serialize(b)).toEqual({
    rows: {
      ids: ['a'],
      instances: { a: { state: { title: 'B' }, private: {} } },
    },
  });
});

test('deleting a nested cold row edits only its own snapshot without describing a model', () => {
  let builds = 0;
  const Groups = model(
    () => {
      builds++;
      const Rows = model(() => ({ name: createStore('') }));
      return { Rows };
    },
    { name: 'groups' },
  );
  const Rows = Groups.instances.at('g').instance.models.Rows;
  const row = { state: { name: 'kept' }, private: {} };
  const values = {
    groups: {
      ids: ['g'],
      instances: {
        g: {
          state: {},
          private: {},
          children: {
            Rows: { ids: ['a', 'b'], instances: { a: row, b: row } },
          },
        },
      },
    },
  };
  const scope = fork({ values });
  scopeBind(Rows.instances.delete, { scope })('a');
  expect(builds).toBe(0);
  expect(values.groups.instances.g.children.Rows.ids).toEqual(['a', 'b']);
  const client = fork({ values: serialize(scope) });
  scopeBind(Groups.instances.activate, { scope: client })();
  expect(client.getState(Rows.instances.$ids)).toEqual(['b']);
});

test.each(['sample', 'map'])(
  'a projected abort signal remains usable after JSON activation (%s)',
  async mode => {
    const jobs = model(
      ({ $signal }) => ({
        signal:
          mode === 'sample'
            ? sample({ source: $signal })
            : $signal.map(signal => signal),
      }),
      { name: 'jobs' },
    ).instances;
    const server = fork();
    await allSettled(jobs.create, { scope: server, params: { id: 'a' } });
    const scope = fork({
      values: JSON.parse(JSON.stringify(serialize(server))),
    });
    await allSettled(jobs.activate, { scope });
    const signal = scope.getState(jobs.$state).a!.signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(false);
    await allSettled(jobs.delete, { scope, params: 'a' });
    expect(signal.aborted).toBe(true);
  },
);

test('raw activation keeps external signals opaque even when their reason contains the owner', async () => {
  const jobs = model(
    ({ $signal }) => ({
      own: $signal,
      data: sample({
        source: $signal,
        fn: signal => ({ signal, external: AbortSignal.abort({ signal }) }),
      }),
    }),
    { name: 'jobs' },
  ).instances;
  const server = fork();
  await allSettled(jobs.create, { scope: server, params: { id: 'a' } });
  const original = server.getState(jobs.$state).a!;
  const client = fork({ values: serialize(server) });
  await allSettled(jobs.activate, { scope: client });
  const { own, data } = client.getState(jobs.$state).a!;
  expect(data.signal).toBe(original.own);
  expect(own).not.toBe(original.own);
  expect(data.external).toBe(original.data.external);
  expect(data.external.aborted).toBe(true);
  expect(data.external.reason).toBe(original.data.external.reason);
});

test('activation ignores private signal copies from an older snapshot', async () => {
  const jobs = model(
    ({ $signal, restored }) => {
      const $copy = sample({ source: $signal, sid: 'copy' });
      const $live = createStore(false, { serialize: 'ignore' });
      sample({
        clock: restored,
        source: { copy: $copy, signal: $signal },
        fn: ({ copy, signal }) => copy === signal && !copy.aborted,
        target: $live,
      });
      return { live: $live };
    },
    { name: 'jobs' },
  ).instances;
  const scope = fork({
    values: {
      jobs: {
        ids: ['a'],
        instances: { a: { state: {}, private: { copy: {} } } },
      },
    },
  });
  await allSettled(jobs.activate, { scope });
  expect(scope.getState(jobs.$state).a?.live).toBe(true);
  expect(serialize(scope)).not.toHaveProperty('jobs.instances.a.private.copy');
});

test('activation preserves an explicit null in direct and wrapped signal projections', async () => {
  const jobs = model(
    ({ $signal }) => {
      const disable = createEvent();
      const $enabled = createStore(true).on(disable, () => false);
      const source = { enabled: $enabled, signal: $signal };
      return {
        disable,
        enabled: $enabled,
        direct: combine(source, ({ enabled, signal }) =>
          enabled ? signal : null,
        ),
        data: combine(source, ({ enabled, signal }) => ({
          signal: enabled ? signal : null,
        })),
      };
    },
    { name: 'jobs' },
  ).instances;
  const server = fork();
  await allSettled(jobs.create, { scope: server, params: { id: 'a' } });
  await allSettled(jobs.at('a').disable, { scope: server });
  const client = fork({
    values: JSON.parse(JSON.stringify(serialize(server))),
  });
  await allSettled(jobs.activate, { scope: client });
  expect(client.getState(jobs.$state).a).toEqual({
    enabled: false,
    direct: null,
    data: { signal: null },
  });
});

test('activation derives a fresh signal exposed by an enumerable getter', async () => {
  const jobs = model(
    ({ $signal }) => ({
      signal: $signal,
      data: $signal.map(signal => ({
        get signal() {
          return signal;
        },
        title: 'draft',
      })),
    }),
    { name: 'jobs' },
  ).instances;
  const server = fork();
  await allSettled(jobs.create, { scope: server, params: { id: 'a' } });
  const client = fork({
    values: JSON.parse(JSON.stringify(serialize(server))),
  });
  await allSettled(jobs.activate, { scope: client });
  const row = client.getState(jobs.$state).a!;
  expect(row.data.signal).toBe(row.signal);
  expect(row.data.title).toBe('draft');
});

test('activation can walk deeply nested sampled data without recursive calls', async () => {
  const jobs = model(
    () => {
      let tree: object = { value: 42 };
      for (let i = 0; i < 15000; i++) tree = { child: tree };
      const source = createStore(tree, { serialize: 'ignore' });
      return { copy: sample({ source }) };
    },
    { name: 'jobs' },
  ).instances;
  const server = fork();
  await allSettled(jobs.create, { scope: server, params: { id: 'a' } });
  const client = fork({ values: serialize(server) });
  await allSettled(jobs.activate, { scope: client });
  expect(client.getState(jobs.$ids)).toEqual(['a']);
});
