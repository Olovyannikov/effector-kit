// @vitest-environment jsdom
import { allSettled, createEffect, createWatch, fork } from 'effector';
import { Provider } from 'effector-react';
import { act, render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import { model, task } from '../lib';
import { useTaskPending } from '../lib/react';

let counter = 0;
const uniq = (name: string) => `task-${name}-${counter++}`;

interface Deferred {
  params: { id: string; title: string; signal: AbortSignal };
  resolve: (value: string) => void;
  reject: (error: Error) => void;
}

function setup() {
  const Notes = model({ name: uniq('notes'), defaults: { title: '' } });
  const saveFx = createEffect<Deferred['params'], string>(() => 'unused');
  const save = task(Notes, {
    effect: saveFx,
    map: ({ id, state, signal }) => ({ id, title: state.title, signal }),
  });
  const calls: Deferred[] = [];
  const scope = fork({
    handlers: [
      [
        saveFx,
        (params: Deferred['params']) =>
          new Promise<string>((resolve, reject) => {
            calls.push({ params, resolve, reject });
            // Как `fetch`: отменённый запрос завершается ошибкой.
            params.signal.addEventListener('abort', () =>
              reject(new Error('aborted')),
            );
          }),
      ],
    ],
  });
  const log: string[] = [];

  createWatch({
    unit: save.done,
    scope,
    fn: ({ id, result }) => log.push(`done:${id}:${result}`),
  });
  createWatch({
    unit: save.failed,
    scope,
    fn: ({ id, error }) => log.push(`failed:${id}:${error.message}`),
  });
  createWatch({
    unit: save.aborted,
    scope,
    fn: ids => log.push(`aborted:${ids.join(',')}`),
  });

  return { Notes, save, saveFx, scope, calls, log };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('task', () => {
  test('запуск на экземпляр: параметры из экземпляра, pending по id', async () => {
    const { Notes, save, scope, calls, log } = setup();

    await allSettled(Notes.create, {
      scope,
      params: [
        { id: 'a', data: { title: 'A' } },
        { id: 'b', data: { title: 'B' } },
      ],
    });

    void allSettled(save.start, { scope, params: { id: 'a' } });
    await settle();

    expect(scope.getState(save.$pending)).toEqual({ a: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.params).toMatchObject({ id: 'a', title: 'A' });

    calls[0]!.resolve('saved');
    await allSettled(scope);

    expect(log).toEqual(['done:a:saved']);
    expect(scope.getState(save.$pending)).toEqual({});
  });

  test('повторный запуск того же экземпляра не делает второго запроса', async () => {
    const { Notes, save, scope, calls } = setup();

    await allSettled(Notes.create, {
      scope,
      params: [{ id: 'a' }, { id: 'b' }],
    });

    void allSettled(save.start, { scope, params: { id: 'a' } });
    void allSettled(save.start, { scope, params: { id: 'a' } });
    void allSettled(save.start, { scope, params: { id: 'b' } });
    void allSettled(save.start, { scope, params: { id: 'missing' } });
    await settle();

    expect(calls.map(call => call.params.id)).toEqual(['a', 'b']);
  });

  test('abort отменяет сигнал, результат отменённого запуска отбрасывается', async () => {
    const { Notes, save, scope, calls, log } = setup();

    await allSettled(Notes.create, { scope, params: { id: 'a' } });
    void allSettled(save.start, { scope, params: { id: 'a' } });
    await settle();
    await allSettled(save.abort, { scope, params: 'a' });

    expect(calls[0]!.params.signal.aborted).toBe(true);
    expect(scope.getState(save.$pending)).toEqual({});

    // После отмены можно запустить заново; ответ старого запуска никуда не идёт.
    void allSettled(save.start, { scope, params: { id: 'a' } });
    await settle();

    // Ошибка отменённого запроса уже пришла — и не стала `failed`.
    expect(log).toEqual(['aborted:a']);
    expect(scope.getState(save.$pending)).toEqual({ a: true });

    calls[1]!.resolve('second');
    await allSettled(scope);

    expect(log).toEqual(['aborted:a', 'done:a:second']);
  });

  test('удаление экземпляра отменяет его запуск', async () => {
    const { Notes, save, scope, calls, log } = setup();

    await allSettled(Notes.create, {
      scope,
      params: [{ id: 'a' }, { id: 'b' }],
    });
    void allSettled(save.start, { scope, params: { id: 'a' } });
    void allSettled(save.start, { scope, params: { id: 'b' } });
    await settle();
    // `allSettled` ждал бы и запуск `b`, который ещё идёт.
    void allSettled(Notes.delete, { scope, params: 'a' });
    await settle();

    expect(calls[0]!.params.signal.aborted).toBe(true);
    expect(calls[1]!.params.signal.aborted).toBe(false);
    expect(log).toEqual(['aborted:a']);
    expect(scope.getState(save.$pending)).toEqual({ b: true });

    // Отмена того, что не запущено, фактом не считается.
    void allSettled(save.abort, { scope, params: ['a', 'missing'] });
    await settle();
    expect(log).toEqual(['aborted:a']);

    calls[1]!.reject(new Error('boom'));
    await allSettled(scope);

    expect(log).toEqual(['aborted:a', 'failed:b:boom']);
  });

  test('rename: запуск переезжает на новый id, алиас работает', async () => {
    const { Notes, save, scope, calls, log } = setup();

    await allSettled(Notes.create, { scope, params: { id: 'draft' } });
    void allSettled(save.start, { scope, params: { id: 'draft' } });
    await settle();
    void allSettled(Notes.rename, {
      scope,
      params: { from: 'draft', to: 'n1' },
    });
    await settle();

    expect(scope.getState(save.$pending)).toEqual({ n1: true });

    calls[0]!.resolve('ok');
    await allSettled(scope);

    expect(log).toEqual(['done:n1:ok']);
  });

  test('без map эффект получает params как есть', async () => {
    const Notes = model({ name: uniq('plain'), defaults: { title: '' } });
    const seen: number[] = [];
    const fx = createEffect((value: number) => {
      seen.push(value);

      return value * 2;
    });
    const double = task(Notes, { effect: fx });
    const scope = fork();
    const results: number[] = [];

    createWatch({
      unit: double.done,
      scope,
      fn: ({ result, params }) => results.push(result + params),
    });

    await allSettled(Notes.create, { scope, params: { id: 'a' } });
    await allSettled(double.start, { scope, params: { id: 'a', params: 2 } });

    expect(seen).toEqual([2]);
    expect(results).toEqual([6]);
  });

  test('useTaskPending следит за своим экземпляром', async () => {
    const { Notes, save, scope, calls } = setup();
    const Status = ({ id }: { id: string }) => (
      <span data-testid={id}>
        {useTaskPending(save, id) ? 'saving' : 'idle'}
      </span>
    );

    await allSettled(Notes.create, {
      scope,
      params: [{ id: 'a' }, { id: 'b' }],
    });

    render(
      <Provider value={scope}>
        <Status id="a" />
        <Status id="b" />
      </Provider>,
    );

    await act(async () => {
      void allSettled(save.start, { scope, params: { id: 'a' } });
      await settle();
    });

    expect(screen.getByTestId('a').textContent).toBe('saving');
    expect(screen.getByTestId('b').textContent).toBe('idle');

    await act(async () => {
      calls[0]!.resolve('ok');
      await allSettled(scope);
    });

    expect(screen.getByTestId('a').textContent).toBe('idle');
  });
});

describe('task: optimistic', () => {
  function setupPin() {
    const Notes = model({
      name: uniq('pin'),
      defaults: { title: '', pinned: false },
    });
    const calls: {
      resolve: () => void;
      reject: (error: Error) => void;
    }[] = [];
    const pinFx = createEffect<{ pinned: boolean; signal: AbortSignal }, void>(
      () => {},
    );
    const pin = task(Notes, {
      effect: pinFx,
      map: ({ params, signal }: { params: boolean; signal: AbortSignal }) => ({
        pinned: params,
        signal,
      }),
      optimistic: (note, pinned: boolean) => ({ ...note, pinned }),
    });
    const scope = fork({
      handlers: [
        [
          pinFx,
          ({ signal }: { signal: AbortSignal }) =>
            new Promise<void>((resolve, reject) => {
              calls.push({ resolve, reject });
              signal.addEventListener('abort', () =>
                reject(new Error('aborted')),
              );
            }),
        ],
      ],
    });
    const note = (id: string) => scope.getState(Notes.$instances)[id];

    return { Notes, pin, scope, calls, note };
  }

  test('экземпляр меняется сразу; успех оставляет запись', async () => {
    const { Notes, pin, scope, calls, note } = setupPin();

    await allSettled(Notes.create, { scope, params: { id: 'a' } });
    void allSettled(pin.start, { scope, params: { id: 'a', params: true } });
    await settle();

    expect(note('a')).toEqual({ title: '', pinned: true });

    calls[0]!.resolve();
    await allSettled(scope);

    expect(note('a')).toEqual({ title: '', pinned: true });
  });

  test('ошибка откатывает запись, но не чужие правки', async () => {
    const { Notes, pin, scope, calls, note } = setupPin();

    await allSettled(Notes.create, { scope, params: { id: 'a' } });
    void allSettled(pin.start, { scope, params: { id: 'a', params: true } });
    await settle();
    void allSettled(Notes.update, {
      scope,
      params: { id: 'a', data: { title: 'Typed meanwhile' } },
    });
    await settle();

    calls[0]!.reject(new Error('offline'));
    await allSettled(scope);

    expect(note('a')).toEqual({ title: 'Typed meanwhile', pinned: false });
  });

  test('поле, которое успели поменять, откат не трогает', async () => {
    const Counters = model({ name: uniq('likes'), defaults: { likes: 0 } });
    let fail!: () => void;
    const likeFx = createEffect(
      () =>
        new Promise<void>((_, reject) => {
          fail = () => reject(new Error('no'));
        }),
    );
    const like = task(Counters, {
      effect: likeFx,
      optimistic: counter => ({ likes: counter.likes + 1 }),
    });
    const scope = fork();

    await allSettled(Counters.create, { scope, params: { id: 'a' } });
    void allSettled(like.start, { scope, params: { id: 'a' } });
    await settle();
    void allSettled(Counters.update, {
      scope,
      params: { id: 'a', data: { likes: 10 } },
    });
    await settle();
    fail();
    await allSettled(scope);

    expect(scope.getState(Counters.$instances).a).toEqual({ likes: 10 });
  });

  test('abort откатывает запись; удаление экземпляра — нет', async () => {
    const { Notes, pin, scope, note } = setupPin();
    const missed: unknown[] = [];

    createWatch({ unit: Notes.missed, scope, fn: fact => missed.push(fact) });

    await allSettled(Notes.create, {
      scope,
      params: [{ id: 'a' }, { id: 'b' }],
    });
    void allSettled(pin.start, { scope, params: { id: 'a', params: true } });
    void allSettled(pin.start, { scope, params: { id: 'b', params: true } });
    await settle();
    void allSettled(pin.abort, { scope, params: 'a' });
    await settle();

    expect(note('a')).toEqual({ title: '', pinned: false });
    expect(note('b')).toEqual({ title: '', pinned: true });

    await allSettled(Notes.delete, { scope, params: 'b' });

    expect(missed).toEqual([]);
  });
});
