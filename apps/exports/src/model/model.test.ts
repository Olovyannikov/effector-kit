import { allSettled, fork, scopeBind, serialize } from 'effector';
import { describe, expect, test, vi } from 'vitest';
import {
  $files,
  cancelled,
  delayFx,
  exportCancelled,
  type ExportedFile,
  exportRequested,
  Exports,
  notifyFx,
  renderFx,
  type RenderParams,
  Toasts,
} from './index';

interface Call extends RenderParams {
  finish: (file: ExportedFile) => void;
}

// The server and the clock do what the test says.
function setup() {
  const calls: Call[] = [];
  const timers: (() => void)[] = [];
  const scope = fork({
    handlers: [
      [
        renderFx,
        (params: RenderParams) =>
          new Promise<ExportedFile>((resolve, reject) => {
            calls.push({ ...params, finish: resolve });
            params.signal.addEventListener('abort', () => reject(cancelled()));
          }),
      ],
      [
        delayFx,
        ({ signal }: { signal: AbortSignal }) =>
          new Promise<void>(resolve => {
            timers.push(resolve);
            signal.addEventListener('abort', () => resolve(), { once: true });
          }),
      ],
    ],
  });
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  // `allSettled` would wait for the exports that are still on the way.
  const request = async (format: RenderParams['format']) => {
    void allSettled(exportRequested, { scope, params: format });
    await tick();
  };
  const running = () => Object.values(scope.getState(Exports.instances.$state));
  const toasts = () =>
    Object.values(scope.getState(Toasts.instances.$state)).map(
      toast => toast.text,
    );

  return { scope, calls, timers, tick, request, running, toasts };
}

describe('exports', () => {
  test('every call brings up its own export; it is gone when the call ends', async () => {
    const { scope, calls, tick, request, running } = setup();

    await request('pdf');
    await request('csv');

    expect(running()).toEqual([
      { format: 'pdf', progress: 0 },
      { format: 'csv', progress: 0 },
    ]);

    // The server calls back from outside of effector.
    calls[0]!.onProgress(0.5);
    await tick();
    expect(running()).toEqual([
      { format: 'pdf', progress: 0.5 },
      { format: 'csv', progress: 0 },
    ]);

    // The second export ends first; the first one goes on.
    calls[1]!.finish({ name: 'report.csv', size: 84 });
    await tick();

    expect(running()).toEqual([{ format: 'pdf', progress: 0.5 }]);
    expect(scope.getState($files)).toEqual([
      { name: 'report.csv', size: 84, key: 1 },
    ]);

    calls[0]!.finish({ name: 'report.pdf', size: 1240 });
    await tick();

    expect(running()).toEqual([]);
    expect(scope.getState($files).map(file => file.name)).toEqual([
      'report.pdf',
      'report.csv',
    ]);
  });

  test('cancelling removes the instance, and it stops its request', async () => {
    const { scope, calls, tick, request, running, toasts } = setup();

    await request('zip');

    const [key] = Object.keys(scope.getState(Exports.instances.$state)) as [
      string,
    ];

    void allSettled(exportCancelled, { scope, params: key });
    await tick();

    expect(calls[0]!.signal.aborted).toBe(true);
    expect(running()).toEqual([]);
    expect(scope.getState($files)).toEqual([]);
    expect(toasts()).toEqual(['The ZIP export was cancelled']);
  });
});

describe('notifications', () => {
  test('a notification lives while its effect runs: until the time is out', async () => {
    const { calls, timers, tick, request, toasts } = setup();

    await request('csv');
    calls[0]!.finish({ name: 'report.csv', size: 84 });
    await tick();

    expect(toasts()).toEqual(['report.csv is ready']);

    timers[0]!();
    await tick();
    expect(toasts()).toEqual([]);
  });

  test('or until it is dismissed', async () => {
    const { scope, calls, tick, request, toasts } = setup();

    await request('csv');
    await request('pdf');
    calls[0]!.finish({ name: 'report.csv', size: 84 });
    calls[1]!.finish({ name: 'report.pdf', size: 1240 });
    await tick();

    const [first] = Object.keys(scope.getState(Toasts.instances.$state)) as [
      string,
    ];

    void allSettled(Toasts.dismissed, { scope, params: { id: first } });
    await tick();

    expect(toasts()).toEqual(['report.pdf is ready']);
  });
});

test('processes are not serialized', async () => {
  const { scope, calls, tick, request } = setup();

  await request('pdf');
  calls[0]!.onProgress(0.3);
  await tick();

  // An export is on the way, and the snapshot has nothing of it.
  expect(serialize(scope)).toEqual({});
});

describe('failures and timers', () => {
  test('dismissal completes notifyFx successfully before the timeout', async ({
    onTestFinished,
  }) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const scope = fork();
    const result = scopeBind(notifyFx, { scope })('Ready');
    const [id] = scope.getState(Toasts.instances.$ids);
    expect(vi.getTimerCount()).toBe(1);
    scopeBind(Toasts.instances.at(id!).dismissed, { scope })();
    await expect(result).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    expect(scope.getState(Toasts.instances.$ids)).toEqual([]);

    await allSettled(scope);
  });

  test('a server error is reported as a failure, not as a cancel', async () => {
    const scope = fork({
      handlers: [
        [
          renderFx,
          () => Promise.reject(new Error('The server is not available')),
        ],
        [delayFx, () => new Promise<void>(() => {})],
      ],
    });
    const tick = () => new Promise(resolve => setTimeout(resolve, 0));

    void allSettled(exportRequested, { scope, params: 'csv' });
    await tick();

    expect(
      Object.values(scope.getState(Toasts.instances.$state)).map(
        toast => toast.text,
      ),
    ).toEqual(['The CSV export failed']);
  });

  test('a dismissed notification stops its timer', async () => {
    const signals: AbortSignal[] = [];
    const scope = fork({
      handlers: [
        [renderFx, () => Promise.resolve({ name: 'report.csv', size: 84 })],
        [
          delayFx,
          ({ signal }: { ms: number; signal: AbortSignal }) =>
            new Promise<void>(resolve => {
              signals.push(signal);
              signal.addEventListener('abort', () => resolve());
            }),
        ],
      ],
    });
    const tick = () => new Promise(resolve => setTimeout(resolve, 0));

    void allSettled(exportRequested, { scope, params: 'csv' });
    await tick();

    const [key] = scope.getState(Toasts.instances.$ids) as [string];

    await allSettled(Toasts.dismissed, { scope, params: { id: key } });
    await allSettled(scope);

    expect(signals[0]!.aborted).toBe(true);
    expect(scope.getState(Toasts.instances.$ids)).toEqual([]);
  });
});
