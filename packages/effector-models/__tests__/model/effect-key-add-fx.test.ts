import {
  allSettled,
  attach,
  createEffect,
  createEvent,
  createStore,
  fork,
  sample,
} from 'effector';
import { describe, expect, test } from 'vitest';

import { collection } from '../compat';
import { model } from '../../lib/legacy';

let counter = 0;
const uniq = (name: string) => `ek-${name}-${counter++}`;
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

// A process with a step; it waits for an answer from outside.
const makeJobs = () => {
  const Jobs = model(
    () => {
      const started = createEvent<string>();
      const answered = createEvent<string>();
      const $title = createStore('').on(started, (_, title) => title);

      return { title: $title, started, answered };
    },
    { serialize: 'ignore' },
  ).keyed(uniq('jobs'));
  const signals: AbortSignal[] = [];
  const runFx = Jobs.effect(
    async (run, { title }: { id: string; title: string }) => {
      run.api.started(title);
      signals.push(run.signal);

      return run.once('answered');
    },
    { key: ({ id }) => id },
  );

  return { Jobs, runFx, signals };
};

describe('the key of an instance of a model effect', () => {
  test('the instance lives under the key and is found by it', async () => {
    const { Jobs, runFx } = makeJobs();
    const scope = fork();

    const done = allSettled(runFx, {
      scope,
      params: { id: 'pizza', title: 'Pizza' },
    });
    await tick();

    expect(scope.getState(Jobs.$ids)).toEqual(['pizza']);
    expect(scope.getState(Jobs.$instances).pizza).toEqual({ title: 'Pizza' });

    await allSettled(Jobs.events.answered, {
      scope,
      params: { id: 'pizza', payload: 'ok' },
    });
    await done;

    expect(scope.getState(Jobs.$ids)).toEqual([]);
  });

  test('a taken key fails the effect with KeyTakenError; the first run goes on', async () => {
    const { Jobs, runFx } = makeJobs();
    const scope = fork();
    const failures: Error[] = [];

    runFx.fail.watch(({ error }) => failures.push(error as Error));

    void allSettled(runFx, { scope, params: { id: 'a', title: 'First' } });
    await tick();
    void allSettled(runFx, { scope, params: { id: 'a', title: 'Second' } });
    await tick();

    expect(failures.map(error => error.name)).toEqual(['KeyTakenError']);
    expect(failures[0]!.message).toContain('"a"');
    expect(scope.getState(Jobs.$instances).a).toEqual({ title: 'First' });
  });

  test('two runs in one tick do not take the same key', async () => {
    const { Jobs, runFx } = makeJobs();
    const scope = fork();
    const go = createEvent();
    let failed = 0;

    runFx.fail.watch(() => (failed += 1));
    sample({
      clock: go,
      fn: () => ({ id: 'same', title: 'One' }),
      target: runFx,
    });
    sample({
      clock: go,
      fn: () => ({ id: 'same', title: 'Two' }),
      target: runFx,
    });

    void allSettled(go, { scope });
    await tick();

    expect(failed).toBe(1);
    expect(scope.getState(Jobs.$ids)).toEqual(['same']);
  });

  test('an instance made by create is not taken over', async () => {
    const { Jobs, runFx } = makeJobs();
    const scope = fork();

    await allSettled(Jobs.create, { scope, params: 'own' });
    await expect(
      allSettled(runFx, { scope, params: { id: 'own', title: 'Run' } }),
    ).resolves.toMatchObject({ status: 'fail' });
    expect(scope.getState(Jobs.$ids)).toEqual(['own']);
  });

  test('the key is free again when the run ends', async () => {
    const { Jobs, runFx } = makeJobs();
    const scope = fork();

    const first = allSettled(runFx, { scope, params: { id: 'k', title: '1' } });
    await tick();
    await allSettled(Jobs.events.answered, {
      scope,
      params: { id: 'k', payload: 'done' },
    });
    await first;

    void allSettled(runFx, { scope, params: { id: 'k', title: '2' } });
    await tick();
    expect(scope.getState(Jobs.$instances).k).toEqual({ title: '2' });
  });

  test('the same key in two scopes: deleting in one does not stop the other', async () => {
    const { Jobs, runFx, signals } = makeJobs();
    const first = fork();
    const second = fork();

    void allSettled(runFx, {
      scope: first,
      params: { id: 'shared', title: 'A' },
    });
    const secondDone = allSettled(runFx, {
      scope: second,
      params: { id: 'shared', title: 'B' },
    });
    await tick();

    await allSettled(Jobs.delete, { scope: first, params: 'shared' });
    await tick();

    expect(signals[0]!.aborted).toBe(true);
    expect(signals[1]!.aborted).toBe(false);
    expect(second.getState(Jobs.$instances).shared).toEqual({ title: 'B' });

    // The units are shared: the instance of the second scope still answers.
    await allSettled(Jobs.events.answered, {
      scope: second,
      params: { id: 'shared', payload: 'fine' },
    });
    await expect(secondDone).resolves.toMatchObject({
      status: 'done',
      value: 'fine',
    });
  });

  test('a run whose instance was deleted does not remove the run that took the key next', async () => {
    const Slow = model(
      () => {
        const $step = createStore('');

        return { step: $step };
      },
      { serialize: 'ignore' },
    ).keyed(uniq('slow'));
    const gates: (() => void)[] = [];
    const runFx = Slow.effect(
      async (_run, _id: string) => {
        await new Promise<void>(resolve => gates.push(resolve));
      },
      { key: id => id },
    );
    const scope = fork();

    // `allSettled` would wait for the runs the test holds.
    void allSettled(runFx, { scope, params: 'x' });
    await tick();
    void allSettled(Slow.delete, { scope, params: 'x' });
    await tick();
    void allSettled(runFx, { scope, params: 'x' });
    await tick();
    expect(gates).toHaveLength(2);

    // The first run ends after its instance was deleted and the key taken again.
    gates[0]!();
    await tick();
    await tick();

    expect(scope.getState(Slow.$ids)).toEqual(['x']);

    gates[1]!();
    await tick();
    await tick();
    expect(scope.getState(Slow.$ids)).toEqual([]);
  });

  test('spawn takes the key at the call', async () => {
    const Loads = model(
      () => {
        const loadFx = createEffect(async (id: string) => `loaded ${id}`);
        const $result = createStore('').on(loadFx.doneData, (_, r) => r);

        return { result: $result, loadFx };
      },
      { serialize: 'ignore' },
    ).keyed(uniq('loads'));
    const seen: string[][] = [];
    const loadFx = createEffect(async (id: string) => {
      const pending = Loads.spawn.loadFx(id, { key: `load-${id}` });

      return pending;
    });
    const scope = fork();

    Loads.$ids.updates.watch(ids => seen.push(ids));
    await expect(
      allSettled(loadFx, { scope, params: '7' }),
    ).resolves.toMatchObject({ value: 'loaded 7' });
    expect(seen.flat()).toContain('load-7');
  });
});

describe('addFx', () => {
  const make = () =>
    collection({
      name: uniq('items'),
      defaults: { title: '' },
      createId: index => `item-${index}`,
    });

  test('returns the ids it gave, in the order of the data', async () => {
    const Items = make();
    const scope = fork();

    await allSettled(Items.add, { scope, params: {} });

    const result = await allSettled(Items.addFx, {
      scope,
      params: [{ title: 'A' }, { title: 'B' }],
    });

    expect(result).toEqual({ status: 'done', value: ['item-2', 'item-3'] });
    expect(scope.getState(Items.$instances)['item-3']).toEqual({ title: 'B' });
  });

  test('without data it adds one instance; an empty list adds nothing', async () => {
    const Items = make();
    const scope = fork();

    expect(
      (await allSettled(Items.addFx, { scope, params: undefined })).value,
    ).toEqual(['item-1']);
    expect(
      (await allSettled(Items.addFx, { scope, params: [] })).value,
    ).toEqual([]);
    expect(scope.getState(Items.$ids)).toEqual(['item-1']);
  });

  test('a copy made with attach gets only its own ids; created fires as for add', async () => {
    const Items = make();
    const mineFx = attach({ effect: Items.addFx });
    const mine: string[][] = [];
    const created: string[][] = [];
    const go = createEvent();

    sample({ clock: go, fn: () => ({ title: 'other' }), target: Items.addFx });
    sample({ clock: go, fn: () => ({ title: 'mine' }), target: mineFx });
    sample({ clock: go, fn: () => ({ title: 'other 2' }), target: Items.add });

    const scope = fork();

    mineFx.doneData.watch(ids => mine.push(ids));
    Items.created.watch(ids => created.push(ids));
    await allSettled(go, { scope });

    expect(mine).toHaveLength(1);
    expect(scope.getState(Items.$instances)[mine[0]![0]!]).toEqual({
      title: 'mine',
    });
    expect(new Set(created.flat()).size).toBe(3);
  });
});
