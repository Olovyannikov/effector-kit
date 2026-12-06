import {
  allSettled,
  attach,
  combine,
  createEffect,
  createEvent,
  createStore,
  createWatch,
  type Effect,
  type EventCallable,
  fork,
  sample,
  serialize,
  type Store,
} from 'effector';
import * as effector from 'effector';
import { expect, expectTypeOf, test } from 'vitest';

import { model } from '../lib';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

// Модель с собственным графом: наружу — только то, что вернула функция.
const describeSubmission = (calls: string[], finish: (() => void)[]) =>
  model(() => {
    const submit = createEvent<string>();
    const reset = createEvent();
    const $submitted = createStore(false, { sid: 'submitted' });
    const submitFx = createEffect(async (by: string) => {
      calls.push(by);
      await new Promise<void>(resolve => finish.push(resolve));
    });
    const unsubmitFx = createEffect(() => {});
    const $pending = combine(
      submitFx.pending,
      unsubmitFx.pending,
      (submitting, unsubmitting) => submitting || unsubmitting,
    );

    sample({ clock: submit, target: submitFx });
    sample({ clock: reset, target: unsubmitFx });
    $submitted.on(submitFx.done, () => true).on(unsubmitFx.done, () => false);

    return { $submitted, $pending, submit, reset, submitted: submitFx.done };
  });

test('single: один экземпляр, наружу — интерфейс из функции', async () => {
  const finish: (() => void)[] = [];
  const submission = describeSubmission([], finish).single('setup-single');
  const scope = fork();

  expectTypeOf(submission.submit).toEqualTypeOf<EventCallable<string>>();
  expectTypeOf(submission.$pending).toEqualTypeOf<Store<boolean>>();
  // Внутренние эффекты наружу не попали.
  expect(Object.keys(submission)).toEqual([
    '$submitted',
    '$pending',
    'submit',
    'reset',
    'submitted',
  ]);

  void allSettled(submission.submit, { scope, params: 'me' });
  await tick();
  expect(scope.getState(submission.$pending)).toBe(true);

  finish[0]!();
  await allSettled(scope);
  expect(scope.getState(submission.$submitted)).toBe(true);
  expect(serialize(scope)).toEqual({
    'effector-models:setup-single|submitted': true,
  });
});

test('keyed: экземпляры работают параллельно и независимо', async () => {
  const calls: string[] = [];
  const finish: (() => void)[] = [];
  const Submissions = describeSubmission(calls, finish).keyed('setup-keyed');
  const scope = fork();
  const seen: { key: string; payload: unknown }[] = [];

  createWatch({
    unit: Submissions.any.submitted,
    scope,
    fn: fact => seen.push(fact),
  });

  await allSettled(Submissions.add, { scope, params: ['a', 'b'] });
  await allSettled(Submissions.add, { scope, params: 'a' });
  expect(scope.getState(Submissions.$keys)).toEqual(['a', 'b']);

  // Адресация из статического графа — по ключу.
  void allSettled(Submissions.api.submit, {
    scope,
    params: { key: 'a', params: 'first' },
  });
  void allSettled(Submissions.api.submit, {
    scope,
    params: { key: 'b', params: 'second' },
  });
  void allSettled(Submissions.api.submit, {
    scope,
    params: { key: 'nobody', params: 'lost' },
  });
  await tick();

  const a = Submissions.instance('a');
  const b = Submissions.instance('b');

  expect(calls).toEqual(['first', 'second']);
  expect([scope.getState(a.$pending), scope.getState(b.$pending)]).toEqual([
    true,
    true,
  ]);

  // Второй завершился раньше первого.
  finish[1]!();
  await tick();
  expect([scope.getState(a.$submitted), scope.getState(b.$submitted)]).toEqual([
    false,
    true,
  ]);
  expect([scope.getState(a.$pending), scope.getState(b.$pending)]).toEqual([
    true,
    false,
  ]);
  expect(seen.map(fact => fact.key)).toEqual(['b']);

  finish[0]!();
  await allSettled(scope);
  await allSettled(Submissions.api.reset, { scope, params: { key: 'b' } });
  expect([scope.getState(a.$submitted), scope.getState(b.$submitted)]).toEqual([
    true,
    false,
  ]);

  expectTypeOf(Submissions.api.submit).toEqualTypeOf<
    EventCallable<
      | { key: string; params: string }
      | readonly { key: string; params: string }[]
    >
  >();
  expectTypeOf(Submissions.api.reset).toEqualTypeOf<
    EventCallable<
      | { key: string; params?: undefined }
      | readonly { key: string; params?: undefined }[]
    >
  >();
  expectTypeOf(Submissions.any.submitted).parameter(0).not.toBeAny();
});

test('keyed: состояние экземпляров в scope — изоляция, serialize и hydrate', async () => {
  const finish: (() => void)[] = [];
  const Submissions = describeSubmission([], finish).keyed('setup-scope');
  const first = fork();
  const second = fork();

  await allSettled(Submissions.add, { scope: first, params: 'a' });
  void allSettled(Submissions.api.submit, {
    scope: first,
    params: { key: 'a', params: 'x' },
  });
  await tick();
  finish[0]!();
  await allSettled(first);

  const a = Submissions.instance('a');

  expect(first.getState(a.$submitted)).toBe(true);
  expect(second.getState(a.$submitted)).toBe(false);
  expect(second.getState(Submissions.$keys)).toEqual([]);

  const data = serialize(first);

  expect(data).toEqual({
    'effector-models:setup-scope:keys': ['a'],
    'effector-models:setup-scope:a|submitted': true,
    // Свод состояний сохраняется вместе со сторами экземпляров.
    'effector-models:setup-scope:instances': {
      a: { $submitted: true, $pending: false },
    },
  });

  // Экземпляр, юнитов которого ещё нет: значение приходит из гидрации.
  const hydrated = fork({
    values: {
      'effector-models:setup-scope:keys': ['z'],
      'effector-models:setup-scope:z|submitted': true,
    },
  });

  expect(hydrated.getState(Submissions.instance('z').$submitted)).toBe(true);
});

test('keyed: remove убирает ключ и уничтожает юниты экземпляра', async () => {
  const calls: string[] = [];
  const finish: (() => void)[] = [];
  const Submissions = describeSubmission(calls, finish).keyed('setup-destroy');
  const scope = fork();

  await allSettled(Submissions.add, { scope, params: 'a' });

  const before = Submissions.instance('a');

  await allSettled(Submissions.remove, { scope, params: 'a' });
  await tick();
  expect(scope.getState(Submissions.$keys)).toEqual([]);
  // Ключа нет — вызов по ключу ничего не делает.
  await allSettled(Submissions.api.submit, {
    scope,
    params: { key: 'a', params: 'x' },
  });
  expect(calls).toEqual([]);

  // Добавленный снова — новый экземпляр с новыми юнитами.
  await allSettled(Submissions.add, { scope, params: 'a' });
  expect(Submissions.instance('a')).not.toBe(before);
});

test('keyed: destroyOnRemove: false оставляет юниты до destroy', async () => {
  const Submissions = describeSubmission([], []).keyed('setup-keep-units', {
    destroyOnRemove: false,
  });
  const scope = fork();

  await allSettled(Submissions.add, { scope, params: 'a' });

  const before = Submissions.instance('a');

  await allSettled(Submissions.remove, { scope, params: 'a' });
  await tick();
  expect(Submissions.instance('a')).toBe(before);

  Submissions.destroy('a');
  // Уничтоженный экземпляр сам не возвращается: ключ сначала добавляют снова.
  expect(() => Submissions.instance('a')).toThrowError(/destroyed/);

  await allSettled(Submissions.add, { scope, params: 'a' });
  expect(Submissions.instance('a')).not.toBe(before);
});

test('keyed: instance(key) не воскрешает экземпляр, юниты которого уничтожены', async () => {
  const Counters = model(() => {
    const inc = createEvent();
    const $count = createStore(0).on(inc, n => n + 1);

    return { count: $count, inc };
  }).keyed('setup-no-resurrection');
  const scope = fork();

  await allSettled(Counters.add, { scope, params: 'a' });

  const before = Counters.instance('a');

  await allSettled(Counters.remove, { scope, params: 'a' });
  await tick();

  // Компонент, который ещё держит ключ, получает ошибку, а не тихую утечку юнитов.
  expect(() => Counters.instance('a')).toThrowError(
    /the units of the instance "a" are destroyed/,
  );

  await allSettled(Counters.add, { scope, params: 'a' });
  expect(Counters.instance('a')).not.toBe(before);

  // Ключ, которого не было вовсе, по-прежнему даёт юниты: так читается экземпляр,
  // пришедший из `fork({ values })`.
  const hydrated = fork({
    values: { 'effector-models:setup-no-resurrection:keys': ['z'] },
  });

  expect(hydrated.getState(Counters.instance('z').count)).toBe(0);
});

test('событие снаружи: без $active доходит до юнитов в любом scope, с $active — только где экземпляр есть', async () => {
  const pinged: string[] = [];
  const pingAll = createEvent();
  const Rows = model(({ key, $active }) => {
    const looseFx: Effect<void, void> = createEffect(() => {
      pinged.push(`loose:${key}`);
    });
    const guardedFx: Effect<void, void> = createEffect(() => {
      pinged.push(`guarded:${key}`);
    });

    sample({ clock: pingAll, target: looseFx });
    sample({ clock: pingAll, filter: $active, target: guardedFx });

    return { looseFx };
  }).keyed('setup-active');
  const first = fork();
  const second = fork();

  // Пробный запуск описания не оставляет живых юнитов.
  await allSettled(pingAll, { scope: first });
  expect(pinged).toEqual([]);

  await allSettled(Rows.add, { scope: first, params: ['a', 'b'] });
  await allSettled(pingAll, { scope: first });
  expect(pinged.sort()).toEqual([
    'guarded:a',
    'guarded:b',
    'loose:a',
    'loose:b',
  ]);

  // Во втором scope ключей нет, но юниты общие: неограниченная подписка срабатывает.
  pinged.length = 0;
  await allSettled(pingAll, { scope: second });
  expect(pinged.sort()).toEqual(['loose:a', 'loose:b']);

  // Ключ есть и в другом scope: удаление в первом юниты не уничтожает, и до них
  // по-прежнему доходит событие снаружи — а подписка с `$active` молчит.
  await allSettled(Rows.add, { scope: second, params: 'a' });
  await allSettled(Rows.remove, { scope: first, params: 'a' });
  await tick();
  pinged.length = 0;
  await allSettled(pingAll, { scope: first });
  expect(pinged.sort()).toEqual(['guarded:b', 'loose:a', 'loose:b']);

  // Ключ больше никому не нужен — юниты уничтожены, реагировать некому.
  await allSettled(Rows.remove, { scope: second, params: 'a' });
  await tick();
  pinged.length = 0;
  await allSettled(pingAll, { scope: first });
  expect(pinged.sort()).toEqual(['guarded:b', 'loose:b']);
});

test('single: $active всегда true', async () => {
  const ping = createEvent();
  let calls = 0;

  model(({ $active }) => {
    const pingFx = createEffect(() => {
      calls += 1;
    });

    sample({ clock: ping, filter: $active, target: pingFx });

    return {};
  }).single('setup-active-single');

  await allSettled(ping, { scope: fork() });
  expect(calls).toBe(1);
});

test('keyed: экземпляр знает свой ключ и узнаёт об удалении; api принимает список', async () => {
  const log: string[] = [];
  const Timers = model(({ key, removed }) => {
    const start = createEvent();
    const stopFx = createEffect(() => {
      log.push(`stop:${key}`);
    });
    const $running = createStore(false)
      .on(start, () => true)
      .on(stopFx.done, () => false);

    // Экземпляр сам останавливает свой процесс, когда его убирают.
    sample({
      clock: removed,
      source: $running,
      filter: Boolean,
      target: stopFx,
    });

    return { start, $running };
  }).keyed('setup-lifecycle');
  const scope = fork();
  const gone: string[][] = [];

  createWatch({ unit: Timers.removed, scope, fn: keys => gone.push(keys) });

  await allSettled(Timers.add, { scope, params: ['a', 'b', 'c'] });
  await allSettled(Timers.api.start, {
    scope,
    params: [{ key: 'a' }, { key: 'b' }, { key: 'nobody' }],
  });

  expect(
    ['a', 'b', 'c'].map(key => scope.getState(Timers.instance(key).$running)),
  ).toEqual([true, true, false]);

  await allSettled(Timers.remove, { scope, params: ['a', 'c', 'nobody'] });

  // `c` не работал — останавливать нечего; `nobody` в коллекции не было.
  expect(log).toEqual(['stop:a']);
  expect(gone).toEqual([['a', 'c']]);
  expect(scope.getState(Timers.$keys)).toEqual(['b']);
});

test('single: ключа нет', () => {
  let seen: string | null = 'unset';

  model(({ key }) => {
    seen = key;

    return {};
  }).single('setup-single-key');

  expect(seen).toBeNull();
});

test('keyed: $instances — состояния экземпляров по ключу', async () => {
  const Counters = model(({ removed }) => {
    const inc = createEvent();
    const $count = createStore(0, { sid: 'count' }).on(inc, n => n + 1);
    const $even = $count.map(n => n % 2 === 0);

    // Что не должно пережить удаление, сбрасывается по `removed`.
    $count.reset(removed);

    return { count: $count, even: $even, inc };
  }).keyed('setup-instances');
  const $total = Counters.$instances.map(counters =>
    Object.values(counters).reduce((sum, { count }) => sum + count, 0),
  );
  const scope = fork();

  expectTypeOf(Counters.$instances).toEqualTypeOf<
    Store<Record<string, { readonly count: number; readonly even: boolean }>>
  >();

  await allSettled(Counters.add, { scope, params: ['a', 'b'] });
  expect(scope.getState(Counters.$instances)).toEqual({
    a: { count: 0, even: true },
    b: { count: 0, even: true },
  });

  const before = scope.getState(Counters.$instances);

  await allSettled(Counters.api.inc, {
    scope,
    params: [{ key: 'a' }, { key: 'b' }],
  });
  await allSettled(Counters.api.inc, { scope, params: { key: 'a' } });

  expect(scope.getState(Counters.$instances)).toEqual({
    a: { count: 2, even: true },
    b: { count: 1, even: false },
  });
  expect(scope.getState($total)).toBe(3);

  // Экземпляр, который не менялся, сохраняет ссылку.
  const middle = scope.getState(Counters.$instances);

  await allSettled(Counters.api.inc, { scope, params: { key: 'a' } });
  expect(scope.getState(Counters.$instances)['b']).toBe(middle['b']);
  expect(before).not.toBe(middle);

  // Удалённого экземпляра в своде нет; добавленный снова начинает с начала,
  // потому что описание сбросило стор по `removed`.
  await allSettled(Counters.remove, { scope, params: 'a' });
  expect(Object.keys(scope.getState(Counters.$instances))).toEqual(['b']);
  expect(scope.getState($total)).toBe(1);

  await allSettled(Counters.add, { scope, params: 'a' });
  expect(scope.getState(Counters.$instances)['a']).toEqual({
    count: 0,
    even: true,
  });

  // Сводный стор сериализуется вместе со сторами экземпляров и гидрируется согласованно.
  const hydrated = fork({ values: serialize(scope) });

  expect(hydrated.getState(Counters.$instances)).toEqual(
    scope.getState(Counters.$instances),
  );
  expect(hydrated.getState(Counters.instance('b').count)).toBe(1);

  // Другой scope не затронут.
  expect(fork().getState(Counters.$instances)).toEqual({});
});

test('keyed: экземпляр, добавленный снова, начинает с начала', async () => {
  const Counters = model(() => {
    const inc = createEvent();
    const $count = createStore(0).on(inc, n => n + 1);

    return { count: $count, inc };
  }).keyed('setup-fresh');
  const scope = fork();

  await allSettled(Counters.add, { scope, params: 'a' });
  await allSettled(Counters.api.inc, { scope, params: { key: 'a' } });
  await allSettled(Counters.remove, { scope, params: 'a' });
  await tick();
  await allSettled(Counters.add, { scope, params: 'a' });

  expect(scope.getState(Counters.instance('a').count)).toBe(0);
  expect(scope.getState(Counters.$instances)).toEqual({ a: { count: 0 } });
});

test('keyed: пока ключ есть в другом scope, юниты живы и состояние остаётся', async () => {
  const Counters = model(() => {
    const inc = createEvent();
    const $count = createStore(0).on(inc, n => n + 1);

    return { count: $count, inc };
  }).keyed('setup-shared');
  const first = fork();
  const second = fork();

  await allSettled(Counters.add, { scope: first, params: 'a' });
  await allSettled(Counters.add, { scope: second, params: 'a' });
  await allSettled(Counters.api.inc, { scope: first, params: { key: 'a' } });
  await allSettled(Counters.api.inc, { scope: second, params: { key: 'a' } });
  await allSettled(Counters.api.inc, { scope: second, params: { key: 'a' } });

  await allSettled(Counters.remove, { scope: first, params: 'a' });
  await tick();

  // Второй scope не пострадал.
  expect(second.getState(Counters.$instances)).toEqual({ a: { count: 2 } });

  // В первом состояние осталось: что не должно пережить удаление, сбрасывают по `removed`.
  await allSettled(Counters.add, { scope: first, params: 'a' });
  expect(first.getState(Counters.$instances)).toEqual({ a: { count: 1 } });
});

// Пример из руководства («Модель без состояния»): код тот же, что на странице.
test('модель без собственного состояния: наружу только операции и факты', async () => {
  const log: string[] = [];
  const copyTextFx = createEffect((text: string) => {
    log.push(`copy:${text}`);
  });
  const openPrintFx = createEffect((id: string) => {
    log.push(`print:${id}`);
  });
  const trackFx = createEffect((action: string) => {
    log.push(`track:${action}`);
  });

  const Sharing = model(({ key }) => {
    const linkCopied = createEvent();
    const printed = createEvent();

    // How an operation is carried out is known only here.
    const copyFx = attach({
      effect: copyTextFx,
      mapParams: () => `https://example.com/notes/${key}`,
    });
    const printFx = attach({ effect: openPrintFx, mapParams: () => key ?? '' });

    sample({ clock: linkCopied, target: copyFx });
    sample({ clock: printed, target: printFx });
    sample({ clock: copyFx.done, fn: () => 'copy', target: trackFx });
    sample({ clock: printFx.done, fn: () => 'print', target: trackFx });

    return { linkCopied, printed, shared: copyFx.done };
  });

  // Как единственный экземпляр.
  const sharing = Sharing.single('stateless-single');
  const scope = fork();

  expect(Object.keys(sharing)).toEqual(['linkCopied', 'printed', 'shared']);
  await allSettled(sharing.linkCopied, { scope });
  expect(log).toEqual(['copy:https://example.com/notes/null', 'track:copy']);
  // Состояния нет — сериализовать нечего.
  expect(serialize(scope)).toEqual({});

  // Как коллекция: операции адресуются по ключу, факты приходят с ключом.
  const Sharings = Sharing.keyed('stateless-keyed');
  const seen: string[] = [];

  createWatch({
    unit: Sharings.any.shared,
    scope,
    fn: ({ key }) => seen.push(key),
  });

  log.length = 0;
  await allSettled(Sharings.add, { scope, params: ['a', 'b'] });
  await allSettled(Sharings.api.linkCopied, { scope, params: { key: 'b' } });
  await allSettled(Sharings.api.printed, { scope, params: { key: 'a' } });

  expect(log).toEqual([
    'copy:https://example.com/notes/b',
    'track:copy',
    'print:a',
    'track:print',
  ]);
  expect(seen).toEqual(['b']);
  // У экземпляров нет состояния: в своде только ключи.
  expect(scope.getState(Sharings.$instances)).toEqual({ a: {}, b: {} });
  expect(serialize(scope)).toEqual({
    'effector-models:stateless-keyed:keys': ['a', 'b'],
  });
});

test('model(fn, { name }): сразу коллекция, описание остаётся доступным', async () => {
  const Counters = model(
    () => {
      const inc = createEvent();
      const $count = createStore(0, { sid: 'count' }).on(inc, n => n + 1);

      return { count: $count, inc };
    },
    { name: 'setup-named' },
  );
  const scope = fork();

  await allSettled(Counters.add, { scope, params: 'a' });
  await allSettled(Counters.api.inc, { scope, params: { key: 'a' } });

  expect(scope.getState(Counters.$instances)).toEqual({ a: { count: 1 } });
  expect(Object.keys(serialize(scope)).sort()).toEqual([
    'effector-models:setup-named:a|count',
    'effector-models:setup-named:instances',
    'effector-models:setup-named:keys',
  ]);

  // То же описание — ещё раз, отдельной коллекцией и единственным экземпляром.
  const Others = Counters.keyed('setup-named-others');
  const one = Counters.single('setup-named-one');

  await allSettled(Others.add, { scope, params: 'a' });
  await allSettled(one.inc, { scope });

  expect(scope.getState(Others.$instances)).toEqual({ a: { count: 0 } });
  expect(scope.getState(one.count)).toBe(1);
  expect(scope.getState(Counters.$instances)).toEqual({ a: { count: 1 } });
});

// Плагин Effector оборачивает вызов фабрики в `withFactory({ sid, fn })` — тест делает то же.
const withFactory = (
  effector as unknown as {
    withFactory: <Result>(config: { sid: string; fn: () => Result }) => Result;
  }
).withFactory;

test('model(fn) под плагином Effector: коллекция без имени, sid от плагина', async () => {
  const describe = () =>
    model(() => {
      const inc = createEvent();
      const $count = createStore(0, { sid: 'count' }).on(inc, n => n + 1);

      return { count: $count, inc };
    });
  // Два вызова в разных местах кода — два разных sid от плагина.
  const First = withFactory({ sid: 'aaa', fn: describe });
  const Second = withFactory({ sid: 'bbb', fn: describe });
  const scope = fork();

  await allSettled(First.add, { scope, params: 'x' });
  await allSettled(Second.add, { scope, params: 'x' });
  await allSettled(First.api.inc, { scope, params: { key: 'x' } });

  expect(scope.getState(First.$instances)).toEqual({ x: { count: 1 } });
  expect(scope.getState(Second.$instances)).toEqual({ x: { count: 0 } });

  const data = serialize(scope);

  expect(Object.keys(data).sort()).toEqual([
    'aaa|effector-models:model:instances',
    'aaa|effector-models:model:keys',
    'aaa|effector-models:model:x|count',
    'bbb|effector-models:model:instances',
    'bbb|effector-models:model:keys',
  ]);

  const hydrated = fork({ values: data });

  expect(hydrated.getState(First.instance('x').count)).toBe(1);
  expect(hydrated.getState(Second.instance('x').count)).toBe(0);
});

test('model(fn) без имени и без плагина: описание работает, коллекции нет', async () => {
  const Counter = model(() => {
    const inc = createEvent();
    const $count = createStore(0).on(inc, n => n + 1);

    return { count: $count, inc };
  });

  expect(() => Counter.add).toThrowError(/needs a name/);
  expect(() => Counter.add).toThrowError(/serialize: 'ignore'/);
  expect(() => Counter.$instances).toThrowError(/factories/);

  // `single` и `keyed` с именем работают как раньше.
  const Counters = Counter.keyed('setup-unnamed');
  const scope = fork();

  await allSettled(Counters.add, { scope, params: 'a' });
  expect(scope.getState(Counters.$instances)).toEqual({ a: { count: 0 } });
});

test("serialize: 'ignore' — коллекция не сериализуется, имя не нужно", async () => {
  // Запуски эффектов живут только во время работы: гидрировать их незачем.
  const Jobs = model(
    () => {
      const progressed = createEvent<number>();
      const $done = createStore(0).on(progressed, (_, done) => done);
      const $label = createStore('', { sid: 'label' });

      return { done: $done, label: $label, progressed };
    },
    { serialize: 'ignore' },
  );
  const scope = fork();

  await allSettled(Jobs.add, { scope, params: 'a' });
  await allSettled(Jobs.api.progressed, {
    scope,
    params: { key: 'a', params: 40 },
  });

  expect(scope.getState(Jobs.$instances)).toEqual({
    a: { done: 40, label: '' },
  });
  // Ни ключей, ни свода состояний: в снимке нет ничего от коллекции.
  expect(serialize(scope)).toEqual({});

  // С именем — то же: имя даёт sid, но коллекция в снимок не попадает.
  const Named = model(() => ({ ping: createEvent() }), {
    name: 'setup-ignored',
    serialize: 'ignore',
  });

  await allSettled(Named.add, { scope, params: 'x' });
  expect(serialize(scope)).toEqual({});
  expect(scope.getState(Named.$keys)).toEqual(['x']);
});
