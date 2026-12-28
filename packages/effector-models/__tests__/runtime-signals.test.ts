/** @vitest-environment jsdom */
import {
  allSettled,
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
