import { allSettled, type EventCallable, fork, serialize } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $activeCount,
  allCancelled,
  allStarted,
  downloadFx,
  type DownloadParams,
  Files,
  filesLoaded,
  removeClicked,
} from './index';

interface Call extends DownloadParams {
  finish: () => void;
  fail: () => void;
}

// The backend does what the test says; an aborted request rejects.
async function setup() {
  const calls: Call[] = [];
  const scope = fork({
    handlers: [
      [
        downloadFx,
        (params: DownloadParams) =>
          new Promise<void>((resolve, reject) => {
            calls.push({
              ...params,
              finish: resolve,
              fail: () => reject(new Error('Network error')),
            });
            params.signal.addEventListener('abort', () =>
              reject(new Error('aborted')),
            );
          }),
      ],
    ],
  });

  await allSettled(filesLoaded, {
    scope,
    params: [
      { id: 'a', name: 'a.pdf', size: 100 },
      { id: 'b', name: 'b.zip', size: 200 },
      { id: 'c', name: 'c.mp4', size: 300 },
    ],
  });

  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  // `allSettled` would wait for the downloads that are still on the way.
  const fire = async <T = void>(unit: EventCallable<T>, params?: T) => {
    void allSettled(unit, { scope, params: params as T });
    await tick();
  };
  // What the screen reads: the state of one file.
  const file = (id: string) => {
    const { loaded, status, loading } = Files.instance(id);

    return {
      loaded: scope.getState(loaded),
      status: scope.getState(status),
      loading: scope.getState(loading),
    };
  };
  const loadingIds = () =>
    scope.getState(Files.$ids).filter(id => file(id).loading);
  const start = (id: string) => fire(Files.events.start, { id });
  const cancel = (id: string) => fire(Files.events.cancel, { id });
  const callOf = (name: string) => calls.findLast(call => call.name === name)!;

  return { scope, calls, fire, file, callOf, tick, loadingIds, start, cancel };
}

describe('downloads model', () => {
  test('a download reports its progress and ends as done', async () => {
    const { scope, file, callOf, tick, loadingIds, start } = await setup();

    await start('a');

    expect(loadingIds()).toEqual(['a']);
    expect(callOf('a.pdf')).toMatchObject({ name: 'a.pdf', size: 100 });

    // The request calls back from outside of effector.
    callOf('a.pdf').onProgress(40);
    await tick();
    expect(file('a')).toMatchObject({ loaded: 40, status: 'idle' });

    callOf('a.pdf').onProgress(100);
    callOf('a.pdf').finish();
    await allSettled(scope);

    expect(file('a')).toMatchObject({ loaded: 100, status: 'done' });
    expect(scope.getState($activeCount)).toBe(0);
  });

  test('cancel aborts the request; what was received stays', async () => {
    const { file, callOf, loadingIds, start, cancel } = await setup();

    await start('a');
    await start('b');
    callOf('a.pdf').onProgress(60);
    await new Promise(resolve => setTimeout(resolve, 0));

    await cancel('a');

    expect(callOf('a.pdf').signal.aborted).toBe(true);
    expect(file('a')).toMatchObject({ loaded: 60, status: 'cancelled' });
    // The other file goes on.
    expect(callOf('b.zip').signal.aborted).toBe(false);
    expect(loadingIds()).toEqual(['b']);
  });

  test('a new attempt starts from zero', async () => {
    const { calls, file, callOf, start, cancel } = await setup();

    await start('a');
    callOf('a.pdf').onProgress(60);
    await cancel('a');
    await start('a');

    expect(calls).toHaveLength(2);
    expect(file('a')).toMatchObject({ loaded: 0, status: 'idle' });
    expect(callOf('a.pdf').signal.aborted).toBe(false);
  });

  test('a late progress of an aborted attempt does not reach the next one', async () => {
    const { calls, file, start, cancel, tick } = await setup();

    await start('a');
    await cancel('a');
    await start('a');

    // The first request calls back after it was aborted.
    calls[0]!.onProgress(90);
    await tick();

    expect(file('a')).toMatchObject({ loaded: 0, status: 'idle' });
  });

  test('removing a file on the way aborts its request', async () => {
    const { scope, fire, callOf, loadingIds, start } = await setup();

    await start('a');
    await fire(removeClicked, 'a');

    expect(callOf('a.pdf').signal.aborted).toBe(true);
    expect(scope.getState(Files.$ids)).toEqual(['b', 'c']);
    expect(scope.getState($activeCount)).toBe(0);
    expect(loadingIds()).toEqual([]);
  });

  test('a failed download can be retried', async () => {
    const { scope, file, callOf, loadingIds, start } = await setup();

    await start('a');
    callOf('a.pdf').fail();
    await allSettled(scope);

    expect(file('a').status).toBe('failed');

    await start('a');
    expect(loadingIds()).toEqual(['a']);
  });

  test('"download all" starts what is not busy and not downloaded; "cancel all" stops everything', async () => {
    const { scope, calls, fire, file, callOf, tick, loadingIds, start } =
      await setup();

    await start('a');
    callOf('a.pdf').finish();
    await tick();
    await start('b');

    await fire(allStarted);

    // `a` is downloaded, `b` is on the way: only `c` is started.
    expect(calls.map(call => call.name)).toEqual(['a.pdf', 'b.zip', 'c.mp4']);
    expect(scope.getState($activeCount)).toBe(2);

    await fire(allCancelled);

    expect(scope.getState($activeCount)).toBe(0);
    expect(callOf('b.zip').signal.aborted).toBe(true);
    expect(callOf('c.mp4').signal.aborted).toBe(true);
    expect([file('a').status, file('b').status, file('c').status]).toEqual([
      'done',
      'cancelled',
      'cancelled',
    ]);

    // Everything that is not downloaded starts again, each with its own run.
    await fire(allStarted);
    expect(loadingIds()).toEqual(['b', 'c']);
  });
});

// The Effector plugin is on in `vite.config.ts`: the stores inside the description of a
// file get sids, so the state of every file is serialized and comes back.
test('the state of every file is serialized and hydrated', async () => {
  const { scope, fire, callOf, tick } = await setup();

  await fire(Files.events.start, { id: 'a' });
  callOf('a.pdf').onProgress(40);
  await tick();

  const data = serialize(scope);
  const ofFileA = Object.keys(data).filter(key =>
    key.startsWith('effector-models:files:a|'),
  );

  // name, size and loaded. The status is still `idle` — a store at its initial
  // value is left out of a snapshot; the request is `serialize: 'ignore'`.
  expect(ofFileA).toHaveLength(3);

  const hydrated = fork({ values: data });
  const file = Files.instance('a');

  expect(hydrated.getState(file.name)).toBe('a.pdf');
  expect(hydrated.getState(file.loaded)).toBe(40);
  expect(hydrated.getState(Files.$ids)).toEqual(['a', 'b', 'c']);
});
