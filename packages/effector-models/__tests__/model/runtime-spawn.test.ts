import {
  allSettled,
  attach,
  createEffect,
  createEvent,
  createStore,
  fork,
  sample,
  scopeBind,
} from 'effector';
import { expect, expectTypeOf, test } from 'vitest';
import { model, spawn, KeyTakenError, type Context } from '../../lib';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('Exports reports scoped progress, rejects key collisions, releases a cancelled key before late failure', async () => {
  const requests: {
    signal: AbortSignal;
    report: (n: number) => void;
    result: ReturnType<typeof deferred<string>>;
  }[] = [];
  const Exports = model(({ $signal, created }: Context<string>) => {
    const progressed = createEvent<number>();
    const $format = createStore('').on(created, (_, format) => format);
    const $progress = createStore(0).on(progressed, (_, n) => n);
    const runFx = attach({
      source: $signal,
      effect: (signal, _format: string) => {
        const result = deferred<string>();
        requests.push({
          signal,
          report: scopeBind(progressed, { safe: true }),
          result,
        });
        return result.promise;
      },
    });
    return {
      format: $format,
      progress: $progress,
      runFx,
      failed: runFx.failData,
    };
  });
  const a = fork(),
    b = fork();
  const { $ids, $state } = Exports.instances;
  const exportFx = spawn(Exports.runFx, { key: format => format });
  const run = scopeBind(exportFx, { scope: a });
  const failures: unknown[] = [];
  Exports.outputs.failed.watch(v => failures.push(v));
  const first = run('pdf');
  expect(a.getState($ids)).toEqual(['pdf']);
  expect(b.getState($ids)).toEqual([]);
  await expect(run('pdf')).rejects.toBeInstanceOf(KeyTakenError);
  const old = requests[0]!;
  old.report(40);
  expect(a.getState($state).pdf).toEqual({ format: 'pdf', progress: 40 });
  scopeBind(Exports.instances.delete, { scope: a })('pdf');
  expect(old.signal.aborted).toBe(true);
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  const second = run('pdf');
  requests[1]!.report(60);
  old.report(90);
  old.result.reject(Error('old'));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(a.getState($state).pdf?.progress).toBe(60);
  expect(failures).toEqual([]);
  requests[1]!.result.resolve('file');
  await expect(second).resolves.toBe('file');
  expect(a.getState($ids)).toEqual([]);
  await allSettled(a);
});

test('both done and fail can restart the same key immediately', async () => {
  const Exports = model(() => ({
    runFx: createEffect((n: number) => {
      if (n === 1) throw Error('failed');
      return n + 1;
    }),
  }));
  const fx = spawn(Exports.runFx, { key: () => 'fixed' });
  const trace: string[] = [];
  Exports.instances.deleted.watch(() => trace.push('deleted'));
  fx.doneData.watch(n => trace.push('done ' + n));
  fx.failData.watch(() => trace.push('fail'));
  sample({ clock: fx.doneData, filter: n => n === 1, target: fx });
  sample({
    clock: fx.fail,
    filter: ({ params }) => params === 1,
    fn: () => 2,
    target: fx,
  });
  const scope = fork();
  await allSettled(fx, { scope, params: 0 });
  expect(trace).toEqual([
    'deleted',
    'done 1',
    'deleted',
    'fail',
    'deleted',
    'done 3',
  ]);
  expect(scope.getState(Exports.instances.$ids)).toEqual([]);
});

test('a mapped creation payload leaves the local effect input and scope intact', async () => {
  const request = deferred<number>();
  const completed = createEvent<string>();
  const $log = createStore('').on(completed, (_, v) => v);
  const Tasks = model(({ created }: Context<{ title: string }>) => {
    const $title = createStore('').on(created, (_, v) => v.title);
    const runFx = createEffect((_input: string) => request.promise);
    sample({
      clock: runFx.done,
      fn: ({ params }) => params,
      target: completed,
    });
    return { title: $title, runFx };
  });
  const startFx = spawn(Tasks.runFx, {
    payload: input => ({ title: input.toUpperCase() }),
  });
  const scope = fork();
  const result = scopeBind(startFx, { scope })('go');
  expectTypeOf(result).toEqualTypeOf<Promise<number>>();
  const { $ids, $state } = Tasks.instances;
  const id = scope.getState($ids)[0]!;
  expect(scope.getState($state)[id]).toEqual({ title: 'GO' });
  request.resolve(42);
  await expect(result).resolves.toBe(42);
  expect(scope.getState($log)).toBe('go');
  expect(fork().getState($log)).toBe('');
  expect(scope.getState($ids)).toEqual([]);
});

test('parallel anonymous runs finish independently when one is cancelled', async () => {
  const requests = [deferred<number>(), deferred<number>()] as const;
  const Tasks = model(() => ({
    runFx: createEffect((index: 0 | 1) => requests[index].promise),
  }));
  const fx = spawn(Tasks.runFx);
  const scope = fork();
  const start = scopeBind(fx, { scope });
  const a = start(0),
    b = start(1);
  const ids = scope.getState(Tasks.instances.$ids);
  expect(ids.length).toBe(2);
  scopeBind(Tasks.instances.delete, { scope })(ids[0]!);
  await expect(a).rejects.toMatchObject({ name: 'AbortError' });
  requests[0].resolve(1);
  requests[1].resolve(2);
  await expect(b).resolves.toBe(2);
  await allSettled(scope);
  expect(scope.getState(Tasks.instances.$ids)).toEqual([]);
});

test('invalid spawn references fail without publishing an instance', async () => {
  const Tasks = model(() => ({
    start: createEvent(),
    runFx: createEffect(() => 1),
  }));
  // @ts-expect-error JavaScript callers may still pass the old handler signature
  expect(() => spawn(Tasks, () => undefined)).toThrow(TypeError);
  // @ts-expect-error the runtime learns that start is an event on first creation
  const invalidFx = spawn(Tasks.start);
  const scope = fork();
  await expect(scopeBind(invalidFx, { scope })(undefined)).rejects.toThrow(
    'Expected a local effect',
  );
  expect(scope.getState(Tasks.instances.$ids)).toEqual([]);
});

test('the first of two simultaneous spawns owns the key', async () => {
  const launches: string[] = [];
  const Tasks = model(() => ({
    runFx: createEffect((value: string) => {
      launches.push(value);
      return value;
    }),
  }));
  const runFx = spawn(Tasks.runFx, { key: () => 'fixed' });
  const start = createEvent();
  sample({ clock: start, fn: () => 'first', target: runFx, batch: false });
  sample({ clock: start, fn: () => 'second', target: runFx, batch: false });
  await allSettled(start, { scope: fork() });
  expect(launches).toEqual(['first']);
});

test('deletion on creation cancels before the local effect starts and releases the key', async () => {
  const calls: string[] = [];
  const Jobs = model((_ctx: Context<string>) => ({
    runFx: createEffect((input: string) => {
      calls.push(input);
      return input;
    }),
  }));
  const runFx = spawn(Jobs.runFx, { key: () => 'fixed' });
  sample({
    clock: Jobs.instances.created,
    filter: ({ payload }) => payload === 'cancel',
    fn: ({ id }) => id,
    target: Jobs.instances.delete,
  });

  const scope = fork();
  expect(await allSettled(runFx, { scope, params: 'cancel' })).toMatchObject({
    status: 'fail',
    value: { name: 'AbortError' },
  });
  expect(calls).toEqual([]);
  expect(scope.getState(Jobs.instances.$ids)).toEqual([]);
  expect(await allSettled(runFx, { scope, params: 'retry' })).toEqual({
    status: 'done',
    value: 'retry',
  });
  expect(calls).toEqual(['retry']);
});

test('a local spawn rejects pending and subsequent calls when its parent is deleted', async () => {
  const request = deferred<number>();
  const makeRun = () => {
    const child = model(() => ({
      loadFx: createEffect((_n: number) => request.promise),
    }));
    return spawn(child.loadFx);
  };
  let run!: ReturnType<typeof makeRun>;
  const parents = model(() => {
    run = makeRun();
    return {};
  }).instances;
  const scope = fork();
  const other = fork();
  await allSettled(parents.create, { scope, params: { id: 'p' } });
  const start = scopeBind(run, { scope });
  const pending = start(1);
  expect(scope.getState(run.pending)).toBe(true);
  scopeBind(parents.delete, { scope })('p');
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  request.resolve(1);
  await allSettled(scope);
  await expect(start(2)).rejects.toMatchObject({ name: 'AbortError' });
  expect(await allSettled(run, { scope: other, params: 3 })).toMatchObject({
    status: 'fail',
    value: { name: 'AbortError' },
  });
  await allSettled(createEvent(), { scope: other });
});
