import {
  allSettled,
  attach,
  createEffect,
  createEvent,
  createStore,
  createWatch,
  type Effect,
  fork,
  scopeBind,
} from 'effector';
import { expect, expectTypeOf, test } from 'vitest';

import { model, type SpawnConfig } from '../../lib/legacy';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

// Загрузка: пока она идёт, у неё есть состояние и ей можно ответить.
const Upload = model(() => {
  const progressed = createEvent<number>();
  const phaseChanged = createEvent<'uploading' | 'confirming'>();
  const confirmed = createEvent<boolean>();
  const $loaded = createStore(0).on(progressed, (_, loaded) => loaded);
  const $phase = createStore<'uploading' | 'confirming'>('uploading').on(
    phaseChanged,
    (_, phase) => phase,
  );

  return {
    loaded: $loaded,
    phase: $phase,
    progressed,
    phaseChanged,
    confirmed,
  };
});

const setup = (name: string) => {
  const Uploads = Upload.keyed(name);
  const steps: Record<string, (loaded: number) => void> = {};

  // Эффект владеет экземпляром: поднимает его на время работы и убирает в конце.
  const uploadFx = Uploads.effect(async (run, file: string) => {
    await new Promise<void>(resolve => {
      steps[file] = loaded => {
        run.api.progressed(loaded);

        if (loaded >= 100) resolve();
      };
    });

    run.api.phaseChanged('confirming');

    // Эффект ждёт ответа снаружи — события своего экземпляра.
    const publish = await run.once('confirmed');

    return publish ? `${file}:published` : `${file}:discarded`;
  });

  return { Uploads, uploadFx, steps };
};

test('effect: экземпляр живёт, пока идёт эффект, и получает ответы снаружи', async () => {
  const { Uploads, uploadFx, steps } = setup('fx-uploads');
  const scope = fork();
  const results: string[] = [];

  expectTypeOf(uploadFx).toEqualTypeOf<Effect<string, string>>();

  createWatch({
    unit: uploadFx.doneData,
    scope,
    fn: result => results.push(result),
  });

  void allSettled(uploadFx, { scope, params: 'a.png' });
  void allSettled(uploadFx, { scope, params: 'b.png' });
  await tick();

  // Два вызова — два независимых экземпляра.
  const [first, second] = scope.getState(Uploads.$ids) as [string, string];

  expect(scope.getState(Uploads.$ids)).toHaveLength(2);

  steps['a.png']!(40);
  steps['b.png']!(100);
  await tick();

  expect(scope.getState(Uploads.$instances)).toEqual({
    [first]: { loaded: 40, phase: 'uploading' },
    [second]: { loaded: 100, phase: 'confirming' },
  });

  // Ответ работающему эффекту — событие его экземпляра.
  scopeBind(Uploads.events.confirmed, { scope })({ id: second, payload: true });
  await tick();

  expect(results).toEqual(['b.png:published']);
  expect(scope.getState(Uploads.$ids)).toEqual([first]);

  steps['a.png']!(100);
  await tick();
  scopeBind(Uploads.events.confirmed, { scope })({ id: first, payload: false });
  await allSettled(scope);

  expect(results).toEqual(['b.png:published', 'a.png:discarded']);
  expect(scope.getState(Uploads.$ids)).toEqual([]);
  expect(scope.getState(Uploads.$instances)).toEqual({});
});

test('effect: экземпляр убрали снаружи — ожидание прерывается, signal отменён', async () => {
  const Uploads = Upload.keyed('fx-uploads-removed');
  const seen: { aborted: boolean; error: string }[] = [];
  const uploadFx = Uploads.effect(async run => {
    try {
      await run.once('confirmed');
    } catch (error) {
      seen.push({
        aborted: run.signal.aborted,
        error: (error as Error).name,
      });

      throw error;
    }
  });
  const scope = fork();
  const failed: string[] = [];

  createWatch({
    unit: uploadFx.failData,
    scope,
    fn: error => failed.push(error.name),
  });

  void allSettled(uploadFx, { scope });
  await tick();

  const [key] = scope.getState(Uploads.$ids) as [string];

  scopeBind(Uploads.delete, { scope })(key);
  await allSettled(scope);

  expect(seen).toEqual([{ aborted: true, error: 'AbortError' }]);
  expect(failed).toEqual(['AbortError']);
  expect(scope.getState(Uploads.$ids)).toEqual([]);
});

test('effect: ошибка обработчика тоже убирает экземпляр; запуски в разных scope не пересекаются', async () => {
  const Uploads = Upload.keyed('fx-uploads-scopes');
  let fail = (): void => {};
  const failingFx = Uploads.effect(async (run, loaded: number) => {
    // Юнит вызван сразу, до первого `await`.
    run.api.progressed(loaded);
    await new Promise<void>((_, reject) => {
      fail = () => reject(new Error('network'));
    });
  });
  const waitingFx = Uploads.effect(async run => run.once('confirmed'));
  const first = fork();
  const second = fork();
  const errors: string[] = [];

  createWatch({
    unit: failingFx.failData,
    scope: first,
    fn: error => errors.push(error.message),
  });

  void allSettled(failingFx, { scope: first, params: 10 });
  await tick();
  expect(Object.values(first.getState(Uploads.$instances))).toEqual([
    { loaded: 10, phase: 'uploading' },
  ]);

  fail();
  await allSettled(first);
  expect(errors).toEqual(['network']);
  expect(first.getState(Uploads.$ids)).toEqual([]);

  void allSettled(waitingFx, { scope: first });
  void allSettled(waitingFx, { scope: second });
  await tick();

  const [inFirst] = first.getState(Uploads.$ids) as [string];
  const [inSecond] = second.getState(Uploads.$ids) as [string];

  // У каждого вызова свой ключ: ответ в одном scope не трогает другой.
  expect(inFirst).not.toBe(inSecond);
  scopeBind(Uploads.events.confirmed, { scope: first })({
    id: inFirst,
    payload: true,
  });
  await allSettled(first);

  expect(first.getState(Uploads.$ids)).toEqual([]);
  expect(second.getState(Uploads.$ids)).toEqual([inSecond]);

  scopeBind(Uploads.delete, { scope: second })(inSecond);
  await allSettled(second);
});

// Пример из руководства («Экземпляр на один вызов»): код тот же, что на странице.
test('spawn: экземпляр создаётся внутри обычного эффекта и убирается сам', async () => {
  const answers: Record<string, (title: string) => void> = {};
  const fetchTodoFx = createEffect(
    (id: string) =>
      new Promise<string>(resolve => {
        answers[id] = resolve;
      }),
  );

  // Запрос как модель: что он делает и что о нём видно, описано в одном месте.
  const Queries = model(
    () => {
      const $id = createStore<string | null>(null);
      const $attempt = createStore(0);

      const loadFx = attach({
        source: $attempt,
        effect: async (attempt, id: string) => ({
          title: await fetchTodoFx(id),
          attempt,
        }),
      });

      $id.on(loadFx, (_, id) => id);
      $attempt.on(loadFx, attempt => attempt + 1);

      return { id: $id, attempt: $attempt, loading: loadFx.pending, loadFx };
    },
    { name: 'spawn-queries' },
  );

  // Обычный эффект effector: экземпляр поднимается на время вызова.
  const loadTodoFx = createEffect((id: string) => Queries.spawn.loadFx(id));

  const scope = fork();
  const other = fork();
  const results: { title: string; attempt: number }[] = [];

  expectTypeOf(Queries.spawn.loadFx).toEqualTypeOf<
    (
      params: string,
      config?: SpawnConfig,
    ) => Promise<{ title: string; attempt: number }>
  >();
  createWatch({
    unit: loadTodoFx.doneData,
    scope,
    fn: result => results.push(result),
  });

  void allSettled(loadTodoFx, { scope, params: 'a' });
  void allSettled(loadTodoFx, { scope, params: 'b' });
  await tick();

  // Пока запросы идут, их видно как экземпляры — со своим состоянием.
  expect(Object.values(scope.getState(Queries.$instances))).toEqual([
    { id: 'a', attempt: 1, loading: true },
    { id: 'b', attempt: 1, loading: true },
  ]);
  expect(other.getState(Queries.$ids)).toEqual([]);

  answers['b']!('Buy milk');
  await tick();

  expect(results).toEqual([{ title: 'Buy milk', attempt: 1 }]);
  expect(Object.values(scope.getState(Queries.$instances))).toEqual([
    { id: 'a', attempt: 1, loading: true },
  ]);

  answers['a']!('Write docs');
  await allSettled(scope);

  expect(results).toHaveLength(2);
  expect(scope.getState(Queries.$ids)).toEqual([]);
});

test('effect: deleted из контекста срабатывает и при успехе, и при удалении снаружи', async () => {
  const ended: string[] = [];
  const Jobs = model(
    ({ deleted }) => {
      const progressed = createEvent<number>();
      const $done = createStore(0).on(progressed, (_, done) => done);

      // Экземпляр удаляют — и командой `delete`, и когда завершился его эффект.
      deleted.watch(() => ended.push('deleted'));

      return { done: $done, progressed };
    },
    { serialize: 'ignore' },
  );
  const scope = fork();

  const finishingFx = Jobs.effect(async run => {
    run.api.progressed(1);
  });

  await allSettled(finishingFx, { scope });
  expect(ended).toEqual(['deleted']);

  let proceed = (): void => {};
  const deletedFx = Jobs.effect(
    () =>
      new Promise<void>(resolve => {
        proceed = resolve;
      }),
  );

  void allSettled(deletedFx, { scope });
  await tick();

  const [id] = scope.getState(Jobs.$ids) as [string];

  scopeBind(Jobs.delete, { scope })(id);
  await tick();
  proceed();
  await allSettled(scope);

  expect(ended).toEqual(['deleted', 'deleted']);
});
