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
  await allSettled(Submissions.create, { scope, params: ['a', 'b'] });
  await allSettled(Submissions.create, { scope, params: 'a' });
  expect(scope.getState(Submissions.$ids)).toEqual(['a', 'b']);

  // Адресация из статического графа — по ключу.
  void allSettled(Submissions.events.submit, {
    scope,
    params: { id: 'a', payload: 'first' },
  });
  void allSettled(Submissions.events.submit, {
    scope,
    params: { id: 'b', payload: 'second' },
  });
  void allSettled(Submissions.events.submit, {
    scope,
    params: { id: 'nobody', payload: 'lost' },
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

  finish[0]!();
  await allSettled(scope);
  await allSettled(Submissions.events.reset, { scope, params: { id: 'b' } });
  expect([scope.getState(a.$submitted), scope.getState(b.$submitted)]).toEqual([
    true,
    false,
  ]);

  expectTypeOf(Submissions.events.submit).toEqualTypeOf<
    EventCallable<
      | { id: string | readonly string[]; payload: string }
      | readonly { id: string | readonly string[]; payload: string }[]
    >
  >();
  expectTypeOf(Submissions.events.reset).toEqualTypeOf<
    EventCallable<
      | { id: string | readonly string[]; payload?: undefined }
      | readonly { id: string | readonly string[]; payload?: undefined }[]
    >
  >();
});

test('keyed: состояние экземпляров в scope — изоляция, serialize и hydrate', async () => {
  const finish: (() => void)[] = [];
  const Submissions = describeSubmission([], finish).keyed('setup-scope');
  const first = fork();
  const second = fork();

  await allSettled(Submissions.create, { scope: first, params: 'a' });
  void allSettled(Submissions.events.submit, {
    scope: first,
    params: { id: 'a', payload: 'x' },
  });
  await tick();
  finish[0]!();
  await allSettled(first);

  const a = Submissions.instance('a');

  expect(first.getState(a.$submitted)).toBe(true);
  expect(second.getState(a.$submitted)).toBe(false);
  expect(second.getState(Submissions.$ids)).toEqual([]);

  const data = serialize(first);

  expect(data).toEqual({
    'effector-models:setup-scope:ids': ['a'],
    'effector-models:setup-scope:a|submitted': true,
    // Свод состояний сохраняется вместе со сторами экземпляров.
    'effector-models:setup-scope:instances': {
      a: { $submitted: true, $pending: false },
    },
  });

  // Экземпляр, юнитов которого ещё нет: значение приходит из гидрации.
  const hydrated = fork({
    values: {
      'effector-models:setup-scope:ids': ['z'],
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

  await allSettled(Submissions.create, { scope, params: 'a' });

  const before = Submissions.instance('a');

  await allSettled(Submissions.delete, { scope, params: 'a' });
  await tick();
  expect(scope.getState(Submissions.$ids)).toEqual([]);
  // Ключа нет — вызов по ключу ничего не делает.
  await allSettled(Submissions.events.submit, {
    scope,
    params: { id: 'a', payload: 'x' },
  });
  expect(calls).toEqual([]);

  // Добавленный снова — новый экземпляр с новыми юнитами.
  await allSettled(Submissions.create, { scope, params: 'a' });
  expect(Submissions.instance('a')).not.toBe(before);
});

test('keyed: destroyOnDelete: false оставляет юниты до destroy', async () => {
  const Submissions = describeSubmission([], []).keyed('setup-keep-units', {
    destroyOnDelete: false,
  });
  const scope = fork();

  await allSettled(Submissions.create, { scope, params: 'a' });

  const before = Submissions.instance('a');

  await allSettled(Submissions.delete, { scope, params: 'a' });
  await tick();
  expect(Submissions.instance('a')).toBe(before);

  Submissions.destroy('a');
  // Уничтоженный экземпляр сам не возвращается: ключ сначала добавляют снова.
  expect(() => Submissions.instance('a')).toThrowError(/destroyed/);

  await allSettled(Submissions.create, { scope, params: 'a' });
  expect(Submissions.instance('a')).not.toBe(before);
});

test('keyed: instance(key) не воскрешает экземпляр, юниты которого уничтожены', async () => {
  const Counters = model(() => {
    const inc = createEvent();
    const $count = createStore(0).on(inc, n => n + 1);

    return { count: $count, inc };
  }).keyed('setup-no-resurrection');
  const scope = fork();

  await allSettled(Counters.create, { scope, params: 'a' });

  const before = Counters.instance('a');

  await allSettled(Counters.delete, { scope, params: 'a' });
  await tick();

  // Компонент, который ещё держит ключ, получает ошибку, а не тихую утечку юнитов.
  expect(() => Counters.instance('a')).toThrowError(
    /the units of the instance "a" are destroyed/,
  );

  await allSettled(Counters.create, { scope, params: 'a' });
  expect(Counters.instance('a')).not.toBe(before);

  // Ключ, которого не было вовсе, по-прежнему даёт юниты: так читается экземпляр,
  // пришедший из `fork({ values })`.
  const hydrated = fork({
    values: { 'effector-models:setup-no-resurrection:ids': ['z'] },
  });

  expect(hydrated.getState(Counters.instance('z').count)).toBe(0);
});

test('событие снаружи: без $active доходит до юнитов в любом scope, с $active — только где экземпляр есть', async () => {
  const pinged: string[] = [];
  const pingAll = createEvent();
  const Rows = model(({ id: key, $active }) => {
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

  await allSettled(Rows.create, { scope: first, params: ['a', 'b'] });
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
  await allSettled(Rows.create, { scope: second, params: 'a' });
  await allSettled(Rows.delete, { scope: first, params: 'a' });
  await tick();
  pinged.length = 0;
  await allSettled(pingAll, { scope: first });
  expect(pinged.sort()).toEqual(['guarded:b', 'loose:a', 'loose:b']);

  // Ключ больше никому не нужен — юниты уничтожены, реагировать некому.
  await allSettled(Rows.delete, { scope: second, params: 'a' });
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
  const Timers = model(({ id: key, deleted: removed }) => {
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

  createWatch({ unit: Timers.deleted, scope, fn: keys => gone.push(keys) });

  await allSettled(Timers.create, { scope, params: ['a', 'b', 'c'] });
  await allSettled(Timers.events.start, {
    scope,
    params: [{ id: 'a' }, { id: 'b' }, { id: 'nobody' }],
  });

  expect(
    ['a', 'b', 'c'].map(key => scope.getState(Timers.instance(key).$running)),
  ).toEqual([true, true, false]);

  await allSettled(Timers.delete, { scope, params: ['a', 'c', 'nobody'] });

  // `c` не работал — останавливать нечего; `nobody` в коллекции не было.
  expect(log).toEqual(['stop:a']);
  expect(gone).toEqual([['a', 'c']]);
  expect(scope.getState(Timers.$ids)).toEqual(['b']);
});

test('single: ключа нет', () => {
  let seen: string | null = 'unset';

  model(({ id: key }) => {
    seen = key;

    return {};
  }).single('setup-single-key');

  expect(seen).toBeNull();
});

test('keyed: $instances — состояния экземпляров по ключу', async () => {
  const Counters = model(({ deleted: removed }) => {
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

  await allSettled(Counters.create, { scope, params: ['a', 'b'] });
  expect(scope.getState(Counters.$instances)).toEqual({
    a: { count: 0, even: true },
    b: { count: 0, even: true },
  });

  const before = scope.getState(Counters.$instances);

  await allSettled(Counters.events.inc, {
    scope,
    params: [{ id: 'a' }, { id: 'b' }],
  });
  await allSettled(Counters.events.inc, { scope, params: { id: 'a' } });

  expect(scope.getState(Counters.$instances)).toEqual({
    a: { count: 2, even: true },
    b: { count: 1, even: false },
  });
  expect(scope.getState($total)).toBe(3);

  // Экземпляр, который не менялся, сохраняет ссылку.
  const middle = scope.getState(Counters.$instances);

  await allSettled(Counters.events.inc, { scope, params: { id: 'a' } });
  expect(scope.getState(Counters.$instances)['b']).toBe(middle['b']);
  expect(before).not.toBe(middle);

  // Удалённого экземпляра в своде нет; добавленный снова начинает с начала,
  // потому что описание сбросило стор по `removed`.
  await allSettled(Counters.delete, { scope, params: 'a' });
  expect(Object.keys(scope.getState(Counters.$instances))).toEqual(['b']);
  expect(scope.getState($total)).toBe(1);

  await allSettled(Counters.create, { scope, params: 'a' });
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

  await allSettled(Counters.create, { scope, params: 'a' });
  await allSettled(Counters.events.inc, { scope, params: { id: 'a' } });
  await allSettled(Counters.delete, { scope, params: 'a' });
  await tick();
  await allSettled(Counters.create, { scope, params: 'a' });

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

  await allSettled(Counters.create, { scope: first, params: 'a' });
  await allSettled(Counters.create, { scope: second, params: 'a' });
  await allSettled(Counters.events.inc, { scope: first, params: { id: 'a' } });
  await allSettled(Counters.events.inc, { scope: second, params: { id: 'a' } });
  await allSettled(Counters.events.inc, { scope: second, params: { id: 'a' } });

  await allSettled(Counters.delete, { scope: first, params: 'a' });
  await tick();

  // Второй scope не пострадал.
  expect(second.getState(Counters.$instances)).toEqual({ a: { count: 2 } });

  // В первом состояние осталось: что не должно пережить удаление, сбрасывают по `removed`.
  await allSettled(Counters.create, { scope: first, params: 'a' });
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

  const Sharing = model(({ id: key }) => {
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

  // Как коллекция: операции адресуются по id.
  const Sharings = Sharing.keyed('stateless-keyed');

  log.length = 0;
  await allSettled(Sharings.create, { scope, params: ['a', 'b'] });
  await allSettled(Sharings.events.linkCopied, { scope, params: { id: 'b' } });
  await allSettled(Sharings.events.printed, { scope, params: { id: 'a' } });

  expect(log).toEqual([
    'copy:https://example.com/notes/b',
    'track:copy',
    'print:a',
    'track:print',
  ]);
  // У экземпляров нет состояния: в своде только id.
  expect(scope.getState(Sharings.$instances)).toEqual({ a: {}, b: {} });
  expect(serialize(scope)).toEqual({
    'effector-models:stateless-keyed:ids': ['a', 'b'],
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

  await allSettled(Counters.create, { scope, params: 'a' });
  await allSettled(Counters.events.inc, { scope, params: { id: 'a' } });

  expect(scope.getState(Counters.$instances)).toEqual({ a: { count: 1 } });
  expect(Object.keys(serialize(scope)).sort()).toEqual([
    'effector-models:setup-named:a|count',
    'effector-models:setup-named:ids',
    'effector-models:setup-named:instances',
  ]);

  // То же описание — ещё раз, отдельной коллекцией и единственным экземпляром.
  const Others = Counters.keyed('setup-named-others');
  const one = Counters.single('setup-named-one');

  await allSettled(Others.create, { scope, params: 'a' });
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

  await allSettled(First.create, { scope, params: 'x' });
  await allSettled(Second.create, { scope, params: 'x' });
  await allSettled(First.events.inc, { scope, params: { id: 'x' } });

  expect(scope.getState(First.$instances)).toEqual({ x: { count: 1 } });
  expect(scope.getState(Second.$instances)).toEqual({ x: { count: 0 } });

  const data = serialize(scope);

  expect(Object.keys(data).sort()).toEqual([
    'aaa|effector-models:model:ids',
    'aaa|effector-models:model:instances',
    'aaa|effector-models:model:x|count',
    'bbb|effector-models:model:ids',
    'bbb|effector-models:model:instances',
  ]);

  const hydrated = fork({ values: data });

  expect(hydrated.getState(First.instance('x').count)).toBe(1);
  expect(hydrated.getState(Second.instance('x').count)).toBe(0);
});

test('model(fn) без имени и без плагина: описание работает, экземпляров нет', async () => {
  const Counter = model(() => {
    const inc = createEvent();
    const $count = createStore(0).on(inc, n => n + 1);

    return { count: $count, inc };
  });

  expect(() => Counter.create).toThrowError(/need a name/);
  expect(() => Counter.create).toThrowError(/serialize: 'ignore'/);
  expect(() => Counter.$instances).toThrowError(/factories/);

  // `single` и `keyed` с именем работают как раньше.
  const Counters = Counter.keyed('setup-unnamed');
  const scope = fork();

  await allSettled(Counters.create, { scope, params: 'a' });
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

  await allSettled(Jobs.create, { scope, params: 'a' });
  await allSettled(Jobs.events.progressed, {
    scope,
    params: { id: 'a', payload: 40 },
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

  await allSettled(Named.create, { scope, params: 'x' });
  expect(serialize(scope)).toEqual({});
  expect(scope.getState(Named.$ids)).toEqual(['x']);
});
