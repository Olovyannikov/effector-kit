/** @vitest-environment jsdom */
import {
  allSettled,
  combine,
  createEvent,
  createStore,
  fork,
  sample,
  serialize,
} from 'effector';
import { expect, test } from 'vitest';
import { model } from '../lib';

test('the signal at a fixed path still belongs to the selected parent', async () => {
  const parents = model(
    ({ $signal: parent }) => ({
      signal: parent,
      Child: model(({ $signal: own }) => {
        const useParent = createEvent();
        const $inherited = createStore(false).on(useParent, () => true);
        const source = { own, parent, inherited: $inherited };
        return {
          useParent,
          own,
          inherited: $inherited,
          data: sample({
            source,
            fn: ({ own, parent, inherited }) => ({
              signal: inherited ? parent : own,
            }),
          }),
        };
      }),
    }),
    { name: 'm' },
  ).instances;
  const child = parents.at('p').Child.instances;
  const server = fork();
  await allSettled(parents.create, { scope: server, params: { id: 'p' } });
  await allSettled(child.create, { scope: server, params: { id: 'a' } });
  await allSettled(child.at('a').useParent, { scope: server });
  expect(server.getState(child.$state).a!.data.signal).toBe(
    server.getState(parents.$state).p!.signal,
  );
  const scope = fork({ values: JSON.parse(JSON.stringify(serialize(server))) });
  await allSettled(parents.activate, { scope });
  const row = scope.getState(child.$state).a!;
  expect(row.inherited).toBe(true);
  expect(row.data.signal).toBe(scope.getState(parents.$state).p!.signal);
  await allSettled(child.delete, { scope, params: 'a' });
  expect(scope.getState(parents.$state).p!.signal.aborted).toBe(false);
  expect(row.data.signal.aborted).toBe(false);
});

test.each(['JSON', 'raw'])(
  'a signal enabled after creation belongs to the client (%s)',
  async mode => {
    const jobs = model(
      ({ $signal }) => {
        const enable = createEvent();
        const $enabled = createStore(false).on(enable, () => true);
        const source = { enabled: $enabled, signal: $signal };
        return {
          enabled: $enabled,
          enable,
          own: $signal,
          direct: sample({
            source,
            fn: ({ signal, enabled }) => (enabled ? signal : null),
          }),
          data: sample({
            source,
            fn: ({ signal, enabled }) => ({ signal: enabled ? signal : null }),
          }),
        };
      },
      { name: 'jobs' },
    ).instances;
    const server = fork();
    await allSettled(jobs.create, { scope: server, params: { id: 'a' } });
    await allSettled(jobs.at('a').enable, { scope: server });
    const wire = serialize(server);
    const scope = fork({
      values: mode === 'raw' ? wire : JSON.parse(JSON.stringify(wire)),
    });
    await allSettled(jobs.activate, { scope });
    const row = scope.getState(jobs.$state).a!;
    expect(row.enabled).toBe(true);
    expect(row.direct).toBe(row.own);
    expect(row.data.signal).toBe(row.own);
    await allSettled(jobs.delete, { scope, params: 'a' });
    expect(row.data.signal?.aborted).toBe(true);
    expect(server.getState(jobs.$state).a!.own.aborted).toBe(false);
  },
);

test.each([
  { raw: true, ignored: false, remove: 'after' },
  { raw: false, ignored: false, remove: 'after' },
  { raw: false, ignored: false, remove: 'before' },
  { raw: false, ignored: false, remove: 'during' },
  { raw: true, ignored: false, remove: 'during' },
  { raw: true, ignored: true, remove: 'never' },
  { raw: false, ignored: true, remove: 'never' },
])(
  'parent restores a child signal (raw=$raw, ignored=$ignored, delete=$remove)',
  async ({ raw, ignored, remove }) => {
    const parents = model(
      () => {
        const Reader = model(({ restored }) => {
          if (remove === 'during')
            sample({
              clock: restored,
              fn: () => 't',
              target: Tasks.instances.delete,
            });
          return {};
        });
        const Tasks = model(
          ({ $signal }) => ({ signal: $signal }),
          ignored ? { serialize: 'ignore' } : {},
        );
        const copy = createEvent();
        const $count = createStore(0).on(copy, n => n + 1);
        const $tasks = Tasks.instances.$state;
        return {
          Reader,
          Tasks,
          copy,
          count: $count,
          direct: sample({
            clock: $count,
            source: $tasks,
            fn: rows => rows.t?.signal ?? null,
          }),
          nested: sample({
            clock: $count,
            source: $tasks,
            fn: rows => [rows.t?.signal ?? null],
          }),
        };
      },
      { name: 'projects' },
    ).instances;
    const parent = parents.at('p');
    const tasks = parent.Tasks.instances;
    const server = fork();
    await allSettled(parents.create, { scope: server, params: { id: 'p' } });
    await allSettled(parent.Reader.instances.create, {
      scope: server,
      params: { id: 'r' },
    });
    await allSettled(tasks.create, {
      scope: server,
      params: [{ id: 't' }, { id: 'other' }],
    });
    await allSettled(parent.copy, { scope: server });
    const wire = serialize(server);
    const values = raw ? wire : JSON.parse(JSON.stringify(wire));
    for (const scope of [fork({ values }), fork({ values })]) {
      if (remove === 'before')
        await allSettled(tasks.delete, { scope, params: 't' });
      await allSettled(parents.activate, { scope });
      const { direct, nested } = scope.getState(parents.$state).p!;
      expect(direct).toBeInstanceOf(AbortSignal);
      expect(nested[0]).toBe(direct);
      if (remove === 'after') {
        expect(direct).toBe(scope.getState(tasks.$state).t!.signal);
        expect(direct?.aborted).toBe(false);
        await allSettled(tasks.delete, { scope, params: 't' });
      }
      expect(direct?.aborted).toBe(true);
      expect(scope.getState(tasks.$ids)).toEqual(ignored ? [] : ['other']);
      if (!ignored)
        expect(scope.getState(tasks.$state).other!.signal.aborted).toBe(false);
      expect(server.getState(tasks.$state).t!.signal.aborted).toBe(false);
    }
  },
);

test.each(['raw', 'JSON'])(
  'deleting a grandchild during activation keeps its parent signal (%s)',
  async mode => {
    const parents = model(
      () => {
        const Reader = model(({ restored }) => {
          sample({
            clock: restored,
            fn: () => 'f',
            target: Tasks.instances.at('t').Files.instances.delete,
          });
          return {};
        });
        const Tasks = model(({ $signal }) => ({
          signal: $signal,
          Files: model(() => ({})),
        }));
        const copy = createEvent();
        const $count = createStore(0).on(copy, n => n + 1);
        const $selected = sample({
          clock: $count,
          source: Tasks.instances.$state,
          fn: rows => rows.t?.signal ?? null,
        });
        return { Reader, Tasks, copy, count: $count, selected: $selected };
      },
      { name: 'projects' },
    ).instances;
    const parent = parents.at('p');
    const tasks = parent.Tasks.instances;
    const files = tasks.at('t').Files.instances;
    const server = fork();
    await allSettled(parents.create, { scope: server, params: { id: 'p' } });
    await allSettled(parent.Reader.instances.create, {
      scope: server,
      params: { id: 'r' },
    });
    await allSettled(tasks.create, { scope: server, params: { id: 't' } });
    await allSettled(files.create, { scope: server, params: { id: 'f' } });
    await allSettled(parent.copy, { scope: server });
    const wire = serialize(server);
    const scope = fork({
      values: mode === 'raw' ? wire : JSON.parse(JSON.stringify(wire)),
    });
    await allSettled(parents.activate, { scope });
    expect(scope.getState(files.$ids)).toEqual([]);
    const signal = scope.getState(parents.$state).p!.selected;
    expect(signal).toBe(scope.getState(tasks.$state).t!.signal);
    expect(signal?.aborted).toBe(false);
    await allSettled(tasks.delete, { scope, params: 't' });
    expect(signal?.aborted).toBe(true);
    expect(server.getState(files.$ids)).toEqual(['f']);
  },
);

test.each([
  { raw: true, readerFirst: false },
  { raw: false, readerFirst: false },
  { raw: true, readerFirst: true },
  { raw: false, readerFirst: true },
])(
  'sibling samples use the same client signal (raw=$raw, readerFirst=$readerFirst)',
  async ({ raw, readerFirst }) => {
    const parents = model(
      () => {
        function reader() {
          return model(() => {
            const copy = createEvent();
            const $count = createStore(0).on(copy, n => n + 1);
            const $selected = sample({
              clock: $count,
              source: Tasks.instances.$state,
              fn: rows => ({ signal: rows.t?.signal ?? null }),
            });
            return { copy, count: $count, selected: $selected };
          });
        }
        const early = readerFirst ? reader() : undefined;
        const Tasks = model(({ $signal }) => ({ signal: $signal }));
        return { Tasks, Reader: early ?? reader() };
      },
      { name: 'projects' },
    ).instances;
    const server = fork();
    const parent = parents.at('p');
    const reader = parent.Reader.instances.at('r');
    const tasks = parent.Tasks.instances;
    await allSettled(parents.create, { scope: server, params: { id: 'p' } });
    await allSettled(parent.Reader.instances.create, {
      scope: server,
      params: { id: 'r' },
    });
    await allSettled(tasks.create, { scope: server, params: { id: 't' } });
    await allSettled(reader.copy, { scope: server });
    const wire = serialize(server);
    const values = raw ? wire : JSON.parse(JSON.stringify(wire));
    for (const scope of [fork({ values }), fork({ values })]) {
      await allSettled(parents.activate, { scope });
      const signal = scope.getState(reader.instance.$state)!.selected.signal;
      expect(signal).toBe(scope.getState(tasks.$state).t!.signal);
      expect(signal?.aborted).toBe(false);
      const next = fork({
        values: JSON.parse(JSON.stringify(serialize(scope))),
      });
      await allSettled(parents.activate, { scope: next });
      const nextSignal = next.getState(reader.instance.$state)!.selected.signal;
      expect(nextSignal).toBe(next.getState(tasks.$state).t!.signal);
      await allSettled(tasks.delete, { scope, params: 't' });
      expect(signal?.aborted).toBe(true);
      expect(nextSignal?.aborted).toBe(false);
      expect(server.getState(tasks.$state).t!.signal.aborted).toBe(false);
    }
    const cold = fork({ values });
    await allSettled(tasks.delete, { scope: cold, params: 't' });
    await allSettled(parents.activate, { scope: cold });
    expect(
      cold.getState(reader.instance.$state)!.selected.signal?.aborted,
    ).toBe(true);
  },
);

test.each(['self', 'array', 'shared', 'named', 'symbol'])(
  'a raw snapshot restores a %s cycle with the client signal on every path',
  async mode => {
    const self = Symbol('self');
    type Data = {
      signal: AbortSignal;
      links: Data[] & { back?: Data };
      alias?: Data[];
      self?: Data;
      [self]?: Data;
      extra: object;
    };
    const extra = { label: 'unchanged' };
    const jobs = model(
      ({ $signal }) => ({
        own: $signal,
        data: sample({
          source: $signal,
          fn: signal => {
            const links: Data['links'] = [];
            const data: Data = { links, signal, extra };
            if (mode === 'self') data.self = data;
            else if (mode === 'named') {
              links.length = 3;
              links.back = data;
            } else if (mode === 'symbol') data[self] = data;
            else links.push(data);
            if (mode === 'shared') data.alias = links;
            return data;
          },
        }),
      }),
      { name: 'jobs' },
    ).instances;
    const server = fork();
    await allSettled(jobs.create, { scope: server, params: { id: 'x' } });
    const original = server.getState(jobs.$state).x!;
    const values = serialize(server);
    const back = (data: Data) =>
      data.self ?? data[self] ?? data.links.back ?? data.links[0];
    const saved = values.jobs.instances.x.state.data;
    expect(back(saved)).toBe(saved);
    expect(saved.signal).not.toBe(original.own);
    expect(back(original.data)).toBe(original.data);
    expect(original.data.signal).toBe(original.own);
    const clients = [fork({ values }), fork({ values })];
    for (const scope of clients) {
      await allSettled(jobs.activate, { scope });
      const { data, own } = scope.getState(jobs.$state).x!;
      expect(back(data)).toBe(data);
      if (mode === 'named') {
        expect(data.links).toHaveLength(3);
        expect(0 in data.links).toBe(false);
      }
      if (mode === 'shared') expect(data.alias).toBe(data.links);
      expect(data.signal).toBe(own);
      expect(data.extra).toBe(extra);
    }
    await allSettled(jobs.delete, { scope: server, params: 'x' });
    const [first, second] = clients.map(
      scope => scope.getState(jobs.$state).x!.data,
    );
    expect(back(first!)!.signal.aborted).toBe(false);
    await allSettled(jobs.delete, { scope: clients[0]!, params: 'x' });
    expect(back(first!)!.signal.aborted).toBe(true);
    expect(back(second!)!.signal.aborted).toBe(false);
  },
);

test.each(['cycle', 'shared branch'])(
  'raw activation preserves a %s across public and private samples',
  async mode => {
    type Link = { signal: AbortSignal; parent?: { link: Link } };
    const jobs = model(
      ({ $signal }) => {
        const $root = sample({
          source: $signal,
          fn: signal => {
            const link: Link = { signal };
            const root = { link };
            if (mode === 'cycle') link.parent = root;
            return root;
          },
        });
        const $link = sample({ source: $root, fn: root => root.link });
        const $alias = sample({ source: $root, sid: 'alias' });
        return {
          own: $signal,
          root: $root,
          link: $link,
          same: combine(
            $root,
            $link,
            $alias,
            (root, link, alias) => root === alias && root.link === link,
          ),
        };
      },
      { name: 'jobs' },
    ).instances;
    const server = fork();
    await allSettled(jobs.create, { scope: server, params: { id: 'a' } });
    const original = server.getState(jobs.$state).a!;
    expect(original.same).toBe(true);
    const values = serialize(server);
    const saved = values.jobs.instances.a;
    expect(saved.state.root.link).toBe(saved.state.link);
    expect(saved.private.alias).toBe(saved.state.root);
    expect(saved.state.link.signal).not.toBe(original.own);
    const clients = [fork({ values }), fork({ values })];
    for (const scope of clients) {
      await allSettled(jobs.activate, { scope });
      const { own, root, link, same } = scope.getState(jobs.$state).a!;
      expect(same).toBe(true);
      expect(root.link).toBe(link);
      if (mode === 'cycle') expect(link.parent).toBe(root);
      expect(link.signal).toBe(own);
      expect(root).not.toBe(saved.state.root);
      expect(original.link.signal).toBe(original.own);
    }
    const [first, second] = clients.map(
      scope => scope.getState(jobs.$state).a!,
    );
    expect(first!.root).not.toBe(second!.root);
    await allSettled(jobs.delete, { scope: clients[0]!, params: 'a' });
    expect(first!.link.signal.aborted).toBe(true);
    expect(second!.link.signal.aborted).toBe(false);
  },
);

test('deduplicated sample values keep their distinct signal owners', async () => {
  const parents = model(
    ({ $signal: parent }) => ({
      signal: parent,
      Child: model(({ $signal: own }) => ({
        own,
        local: sample({ source: own, fn: signal => ({ signal }) }),
        inherited: sample({ source: parent, fn: signal => ({ signal }) }),
      })),
    }),
    { name: 'parents' },
  ).instances;
  const children = parents.at('p').Child.instances;
  const server = fork();
  await allSettled(parents.create, { scope: server, params: { id: 'p' } });
  await allSettled(children.create, { scope: server, params: { id: 'c' } });
  const values = serialize(server);
  const { state } = values.parents.instances.p.children.Child.instances.c;
  // Share the placeholder object but keep each field's signal metadata.
  state.inherited = state.local;

  const scope = fork({ values });
  await allSettled(parents.activate, { scope });
  const { own, local, inherited } = scope.getState(children.$state).c!;
  expect(local.signal).toBe(own);
  expect(inherited.signal).toBe(scope.getState(parents.$state).p!.signal);
  await allSettled(children.delete, { scope, params: 'c' });
  expect(local.signal.aborted).toBe(true);
  expect(inherited.signal.aborted).toBe(false);
});

test('legacy samples infer signal positions separately for the same raw value', async () => {
  const jobs = model(
    ({ $signal }) => ({
      own: $signal,
      first: sample({
        source: $signal,
        fn: signal => ({ left: signal, right: {} }),
      }),
      second: sample({
        source: $signal,
        fn: signal => ({ left: {}, right: signal }),
      }),
    }),
    { name: 'jobs' },
  ).instances;
  const raw = { left: {}, right: {} };
  const row = { state: { first: raw, second: raw }, private: {} };
  const scope = fork({
    values: { jobs: { ids: ['a'], instances: { a: row } } },
  });
  await allSettled(jobs.activate, { scope });
  const { own, first, second } = scope.getState(jobs.$state).a!;
  expect(first.left).toBe(own);
  expect(first.right).toBe(raw.right);
  expect(second.left).toBe(raw.left);
  expect(second.right).toBe(own);
});

test('adding more samples of one object does not rescan its signal', async () => {
  let reads = 0;
  const jobs = model(
    ({ $signal }) => {
      const source = sample({
        source: $signal,
        fn: signal => ({
          get signal() {
            reads++;
            return signal;
          },
        }),
      });
      return { source, a: sample({ source }), b: sample({ source }) };
    },
    { name: 'jobs' },
  ).instances;
  const server = fork();
  await allSettled(jobs.create, { scope: server, params: { id: 'a' } });
  reads = 0;
  const saved = serialize(server).jobs.instances.a.state;
  expect(saved.a).toBe(saved.source);
  expect(saved.b).toBe(saved.source);
  expect(reads).toBeLessThanOrEqual(2);
});

test('raw snapshots keep a foreign abort signal with an enumerable reason intact', async () => {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const ForeignSignal = frame.contentDocument!.defaultView!.AbortSignal;
  frame.remove();
  const jobs = model(
    ({ $signal }) => ({
      own: $signal,
      data: sample({
        source: $signal,
        fn: signal => {
          const reason = { signal };
          // Node stores the reason under an enumerable symbol.
          const external = Object.assign(ForeignSignal.abort(reason), {
            [Symbol('reason')]: reason,
          });
          return { signal, external, [Symbol.toStringTag]: 'AbortSignal' };
        },
      }),
    }),
    { name: 'jobs' },
  ).instances;
  const server = fork();
  await allSettled(jobs.create, { scope: server, params: { id: 'a' } });
  const original = server.getState(jobs.$state).a!;
  expect(original.data.external).not.toBeInstanceOf(AbortSignal);
  const client = fork({ values: serialize(server) });
  await allSettled(jobs.activate, { scope: client });
  const { own, data } = client.getState(jobs.$state).a!;
  expect(data.signal).toBe(own);
  expect(own).not.toBe(original.own);
  expect(data.external).toBe(original.data.external);
  expect(data.external.reason).toBe(original.data.external.reason);
});

test('a raw snapshot preserves the reason of an external aborted signal', async () => {
  const external = AbortSignal.abort('timeout');
  const jobs = model(
    () => ({
      signal: sample({
        source: createStore(false, { serialize: 'ignore' }),
        fn: () => external,
      }),
    }),
    { name: 'jobs' },
  ).instances;
  const server = fork();
  await allSettled(jobs.create, { scope: server, params: { id: 'a' } });
  const client = fork({ values: serialize(server) });
  await allSettled(jobs.activate, { scope: client });
  expect(client.getState(jobs.$state).a!.signal.reason).toBe('timeout');
});

test('failed activation aborts a sampled descendant before its description runs', async () => {
  let fail = false;
  const observed: AbortSignal[] = [];
  const parents = model(
    () => {
      const Reader = model(({ restored }) => {
        sample({ clock: restored, source: $selected }).watch(signal => {
          if (signal) observed.push(signal);
        });
        return {};
      });
      const Middle = model(() => {
        if (fail) throw Error('failed activation');
        return {};
      });
      const Tasks = model(({ $signal }) => ({ signal: $signal }));
      const copy = createEvent();
      const $count = createStore(0).on(copy, n => n + 1);
      const $selected = sample({
        clock: $count,
        source: Tasks.instances.$state,
        fn: rows => rows.t?.signal ?? null,
      });
      return {
        Reader,
        Middle,
        Tasks,
        copy,
        count: $count,
        selected: $selected,
      };
    },
    { name: 'projects' },
  ).instances;
  const parent = parents.at('p');
  const server = fork();
  await allSettled(parents.create, { scope: server, params: { id: 'p' } });
  for (const child of [parent.Reader, parent.Middle, parent.Tasks]) {
    await allSettled(child.instances.create, {
      scope: server,
      params: { id: 't' },
    });
  }
  await allSettled(parent.copy, { scope: server });
  const client = fork({
    values: JSON.parse(JSON.stringify(serialize(server))),
  });
  fail = true;
  await allSettled(parents.activate, { scope: client });
  expect(observed).toHaveLength(1);
  expect(observed[0]!.aborted).toBe(true);
  fail = false;
  await allSettled(parents.activate, { scope: client });
  expect(observed[1]).toBe(
    client.getState(parent.Tasks.instances.$state).t!.signal,
  );
  expect(observed[1]!.aborted).toBe(false);
  await allSettled(parents.delete, { scope: client, params: 'p' });
  expect(observed[1]!.aborted).toBe(true);
});

test('shared values restore in time proportional to unique nodes', async () => {
  let reads = 0;
  const jobs = model(
    () => {
      let data: object = {
        get value() {
          reads++;
          return 1;
        },
      };
      for (let i = 0; i < 16; i++) data = { left: data, right: data };
      const source = createStore(data, { serialize: 'ignore' });
      return { copy: sample({ source }) };
    },
    { name: 'm' },
  ).instances;
  const server = fork();
  await allSettled(jobs.create, { scope: server, params: { id: 'a' } });
  const scope = fork({ values: serialize(server) });
  await allSettled(jobs.activate, { scope });
  expect(reads).toBeLessThan(5);
});

test.each(['current', 'legacy'])(
  'the client can load %s JSON parsed in another realm',
  async mode => {
    const jobs = model(
      ({ $signal }) => ({
        own: $signal,
        data: sample({ source: $signal, fn: signal => ({ signal }) }),
      }),
      { name: 'm' },
    ).instances;
    const server = fork();
    await allSettled(jobs.create, { scope: server, params: { id: 'a' } });
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const parser: JSON = Reflect.get(frame.contentWindow!, 'JSON');
    const values = parser.parse(JSON.stringify(serialize(server)));
    frame.remove();
    expect(Object.getPrototypeOf(values)).not.toBe(Object.prototype);
    if (mode === 'legacy') delete values.m.instances.a.signals;
    const scope = fork({ values });
    await allSettled(jobs.activate, { scope });
    const row = scope.getState(jobs.$state).a!;
    expect(row.data.signal).toBe(row.own);
  },
);

test('a saved empty object can replace an initial signal', async () => {
  const jobs = model(
    ({ $signal }) => {
      const disable = createEvent();
      const $enabled = createStore(true).on(disable, () => false);
      return {
        disable,
        enabled: $enabled,
        data: sample({
          source: { enabled: $enabled, signal: $signal },
          fn: ({ enabled, signal }) => ({ signal: enabled ? signal : {} }),
        }),
      };
    },
    { name: 'jobs' },
  ).instances;
  const server = fork();
  await allSettled(jobs.create, { scope: server, params: { id: 'a' } });
  await allSettled(jobs.at('a').disable, { scope: server });
  const scope = fork({ values: JSON.parse(JSON.stringify(serialize(server))) });
  await allSettled(jobs.activate, { scope });
  const row = scope.getState(jobs.$state).a!;
  expect(row.data.signal).toStrictEqual({});
});
