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
import { model, spawn, KeyTakenError, type Context } from '../lib';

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
  Exports.failed.watch(v => failures.push(v));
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

test('handler binds calls after await, maps created params, and waits for a local answer', async () => {
  const outside = createEvent<string>();
  const $log = createStore('').on(outside, (_, v) => v);
  const Dialogs = model(({ created }: Context<{ title: string }>) => {
    const answer = createEvent<boolean>();
    const change = createEvent<string>();
    const $title = createStore('')
      .on(created, (_, v) => v.title)
      .on(change, (_, v) => v);
    return { answer, change, title: $title, answered: answer.map(v => v) };
  });
  let stale!: () => void;
  const ready = deferred<void>();
  const ask = spawn(
    Dialogs,
    async (dialog, question: string) => {
      const { id, call, once } = dialog.instance;
      stale = () => dialog.change('stale');
      await call(() => outside(id));
      dialog.change(question + '?');
      ready.resolve();
      return once('answered');
    },
    { payload: q => ({ title: q }) },
  );
  const scope = fork();
  const { at, $ids, $state } = Dialogs.instances;
  const result = scopeBind(ask, { scope })('Go');
  expectTypeOf(result).toEqualTypeOf<Promise<boolean>>();
  const id = scope.getState($ids)[0]!;
  expect(scope.getState($state)[id]).toEqual({ title: 'Go' });
  await ready.promise;
  expect(scope.getState($log)).toBe(id);
  expect(scope.getState($state)[id]).toEqual({ title: 'Go?' });
  scopeBind(at(id).answer, { scope })(true);
  await expect(result).resolves.toBe(true);
  expect(stale).toThrow('deleted');
  expect(scope.getState($ids)).toEqual([]);
});

test('parallel anonymous runs wait independently and cancellation rejects once', async () => {
  const Tasks = model(() => ({ finish: createEvent<number>() }));
  const fx = spawn(Tasks, row => row.instance.once('finish'));
  const scope = fork();
  const start = scopeBind(fx, { scope });
  const a = start(undefined),
    b = start(undefined);
  const ids = scope.getState(Tasks.instances.$ids);
  expect(ids.length).toBe(2);
  scopeBind(Tasks.instances.delete, { scope })(ids[0]!);
  scopeBind(Tasks.finish, { scope })({ id: ids[1]!, payload: 2 });
  await expect(a).rejects.toMatchObject({ name: 'AbortError' });
  await expect(b).resolves.toBe(2);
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
