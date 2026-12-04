import { allSettled, type EventCallable, fork } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $activeCount,
  allCancelled,
  allStarted,
  cancelClicked,
  download,
  downloadClicked,
  downloadFx,
  type DownloadParams,
  Files,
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

  await allSettled(Files.create, {
    scope,
    params: [
      { id: 'a', data: { name: 'a.pdf', size: 100 } },
      { id: 'b', data: { name: 'b.zip', size: 200 } },
      { id: 'c', data: { name: 'c.mp4', size: 300 } },
    ],
  });

  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  // `allSettled` would wait for the downloads that are still on the way.
  const fire = async <T = void>(unit: EventCallable<T>, params?: T) => {
    void allSettled(unit, { scope, params: params as T });
    await tick();
  };
  const file = (id: string) => scope.getState(Files.$instances)[id];
  const callOf = (name: string) => calls.findLast(call => call.name === name)!;

  return { scope, calls, fire, file, callOf, tick };
}

describe('downloads model', () => {
  test('a download reports its progress and ends as done', async () => {
    const { scope, fire, file, callOf, tick } = await setup();

    await fire(downloadClicked, 'a');

    expect(scope.getState(download.$pending)).toEqual({ a: true });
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
    const { scope, fire, file, callOf } = await setup();

    await fire(downloadClicked, 'a');
    await fire(downloadClicked, 'b');
    callOf('a.pdf').onProgress(60);
    await new Promise(resolve => setTimeout(resolve, 0));

    await fire(cancelClicked, 'a');

    expect(callOf('a.pdf').signal.aborted).toBe(true);
    expect(file('a')).toMatchObject({ loaded: 60, status: 'cancelled' });
    // The other file goes on.
    expect(callOf('b.zip').signal.aborted).toBe(false);
    expect(scope.getState(download.$pending)).toEqual({ b: true });
  });

  test('a new attempt starts from zero', async () => {
    const { fire, file, callOf, calls } = await setup();

    await fire(downloadClicked, 'a');
    callOf('a.pdf').onProgress(60);
    await fire(cancelClicked, 'a');
    await fire(downloadClicked, 'a');

    expect(calls).toHaveLength(2);
    expect(file('a')).toMatchObject({ loaded: 0, status: 'idle' });
    expect(callOf('a.pdf').signal.aborted).toBe(false);
  });

  test('removing a file on the way aborts its request', async () => {
    const { scope, fire, callOf } = await setup();

    await fire(downloadClicked, 'a');
    await fire(removeClicked, 'a');

    expect(callOf('a.pdf').signal.aborted).toBe(true);
    expect(scope.getState(Files.$ids)).toEqual(['b', 'c']);
    expect(scope.getState(download.$pending)).toEqual({});
  });

  test('a failed download can be retried', async () => {
    const { scope, fire, file, callOf } = await setup();

    await fire(downloadClicked, 'a');
    callOf('a.pdf').fail();
    await allSettled(scope);

    expect(file('a')?.status).toBe('failed');

    await fire(downloadClicked, 'a');
    expect(scope.getState(download.$pending)).toEqual({ a: true });
  });

  test('"download all" starts what is not busy and not downloaded; "cancel all" stops everything', async () => {
    const { scope, fire, file, callOf, calls, tick } = await setup();

    await fire(downloadClicked, 'a');
    callOf('a.pdf').finish();
    await tick();
    await fire(downloadClicked, 'b');

    await fire(allStarted);

    // `a` is downloaded, `b` is on the way: only `c` is started.
    expect(calls.map(call => call.name)).toEqual(['a.pdf', 'b.zip', 'c.mp4']);
    expect(scope.getState($activeCount)).toBe(2);

    await fire(allCancelled);

    expect(scope.getState($activeCount)).toBe(0);
    expect(callOf('b.zip').signal.aborted).toBe(true);
    expect(callOf('c.mp4').signal.aborted).toBe(true);
    expect([file('a')?.status, file('b')?.status, file('c')?.status]).toEqual([
      'done',
      'cancelled',
      'cancelled',
    ]);

    // Everything that is not downloaded starts again, each with its own run.
    await fire(allStarted);
    expect(scope.getState(download.$pending)).toEqual({ b: true, c: true });
  });
});
