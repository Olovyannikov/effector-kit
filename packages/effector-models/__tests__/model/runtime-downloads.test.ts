import {
  attach,
  createEffect,
  createEvent,
  createStore,
  fork,
  sample,
  scopeBind,
} from 'effector';
import { test, expect } from 'vitest';
import { model, type Context } from '../../lib';

test('Downloads handles bulk start, progress, cancel, retry and deletion during a request', async () => {
  const requests: {
    name: string;
    signal: AbortSignal;
    report: (loaded: number) => void;
    finish: () => void;
  }[] = [];
  const Files = model(({ created, deleted }: Context<{ name: string }>) => {
    const start = createEvent();
    const cancel = createEvent();
    const progressed = createEvent<{
      request: AbortController;
      loaded: number;
    }>();
    const $name = createStore('').on(created, (_, v) => v.name);
    const $request = createStore<AbortController | null>(null);
    const $loaded = createStore(0);
    const $done = createStore(false);
    const openFx = createEffect(() => new AbortController());
    const abortFx = createEffect((request: AbortController) => request.abort());
    const downloadFx = attach({
      source: $name,
      effect: (name, request: AbortController) => {
        const report = scopeBind(progressed, { safe: true });
        return new Promise<void>(finish =>
          requests.push({
            name,
            signal: request.signal,
            finish,
            report: loaded => report({ request, loaded }),
          }),
        );
      },
    });
    sample({
      clock: start,
      source: { request: $request, done: $done },
      filter: v => !v.done && !v.request,
      target: openFx,
    });
    sample({ clock: openFx.doneData, target: downloadFx });
    const aborted = sample({
      clock: [cancel, deleted],
      source: $request,
      filter: Boolean,
    });
    sample({ clock: aborted, target: abortFx });
    const completed = sample({
      clock: downloadFx.done,
      source: $request,
      filter: (current, { params }) => current === params,
    });
    $done.on(completed, () => true);
    $request.on(openFx.doneData, (_, v) => v).reset(aborted, completed);
    $loaded.reset(openFx.doneData);
    sample({
      clock: progressed,
      source: $request,
      filter: (current, v) => current === v.request,
      fn: (_, v) => v.loaded,
      target: $loaded,
    });
    return {
      name: $name,
      loaded: $loaded,
      loading: $request.map(Boolean),
      done: $done,
      start,
      cancel,
    };
  });
  const { $ids, $state, create, at } = Files.instances;
  const $activeCount = $state.map(
    rows => Object.values(rows).filter(row => row.loading).length,
  );
  const startAll = createEvent();
  sample({
    clock: startAll,
    source: $ids,
    fn: id => ({ id }),
    target: Files.start,
  });
  const scope = fork();
  const start = scopeBind(startAll, { scope });
  const a = at('a');
  const current = () => scope.getState(a.instance.$state);
  scopeBind(create, { scope })([
    { id: 'a', payload: { name: 'one' } },
    { id: 'b', payload: { name: 'two' } },
  ]);
  start();
  start();
  expect(requests.map(v => v.name)).toEqual(['one', 'two']);
  expect(scope.getState($activeCount)).toBe(2);
  const [first, second] = requests;
  first!.report(30);
  expect(current()?.loaded).toBe(30);
  scopeBind(a.cancel, { scope })();
  expect(first!.signal.aborted).toBe(true);
  expect(scope.getState($activeCount)).toBe(1);
  start();
  first!.report(99);
  first!.finish();
  expect(current()?.loaded).toBe(0);
  scopeBind(Files.instances.delete, { scope })('b');
  expect(second!.signal.aborted).toBe(true);
  second!.finish();
  requests[2]!.report(100);
  requests[2]!.finish();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(scope.getState($activeCount)).toBe(0);
  expect(current()).toEqual({
    name: 'one',
    loaded: 100,
    loading: false,
    done: true,
  });
  start();
  expect(requests.length).toBe(3);
});
