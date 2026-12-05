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
  params: { id: string; title: string };
  resolve: (value: string) => void;
  reject: (error: Error) => void;
}

function setup() {
  const Notes = model({ name: uniq('notes'), defaults: { title: '' } });
  const saveFx = createEffect<Deferred['params'], string>(() => 'unused');
  const save = task(Notes, {
    effect: saveFx,
    map: ({ id, state }) => ({ id, title: state.title }),
  });
  const calls: Deferred[] = [];
  const scope = fork({
    handlers: [
      [
        saveFx,
        (params: Deferred['params']) =>
          new Promise<string>((resolve, reject) => {
            calls.push({ params, resolve, reject });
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

  test('удаление экземпляра: его запуск снимается, результат отбрасывается', async () => {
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

    expect(scope.getState(save.$pending)).toEqual({ b: true });

    // Ответ запроса по удалённому экземпляру никуда не идёт.
    calls[0]!.resolve('late');
    await settle();
    expect(log).toEqual([]);

    calls[1]!.reject(new Error('boom'));
    await allSettled(scope);

    expect(log).toEqual(['failed:b:boom']);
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
