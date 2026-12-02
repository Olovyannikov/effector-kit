/** @vitest-environment jsdom */

import { act, cleanup, renderHook } from '@testing-library/react';
import { allSettled, fork, type Scope } from 'effector';
import { Provider } from 'effector-react';
import type { PropsWithChildren } from 'react';
import { afterEach, describe, expect, test } from 'vitest';

import { aliases, child, model, union } from '../lib';
import {
  useChildIds,
  useChildren,
  useInstance,
  useResolvedId,
  useUnionInstance,
} from '../lib/react';

const Todos = model({ name: 'rr-todos', defaults: { title: '' } });
const Subtasks = model({
  name: 'rr-subtasks',
  defaults: { todoId: '', done: false },
  events: {
    toggled: subtask => ({ ...subtask, done: !subtask.done }),
  },
});
const subtasks = child({ parent: Todos, model: Subtasks, key: 'todoId' });

const Adults = model({ name: 'rr-adults', defaults: { passport: '' } });
const Kids = model({
  name: 'rr-kids',
  defaults: { age: 5 },
  events: {
    aged: (kid, age: number) => ({ ...kid, age }),
  },
});
const passengers = union({ adult: Adults, kid: Kids });

const wrapperFor =
  (scope: Scope) =>
  ({ children }: PropsWithChildren) => (
    <Provider value={scope}>{children}</Provider>
  );

afterEach(() => {
  cleanup();
});

describe('useChildIds', () => {
  test('перерисовывает только при смене набора детей своего родителя', async () => {
    const scope = fork();

    await allSettled(Subtasks.create, {
      scope,
      params: [
        { id: 'a1', data: { todoId: 'a' } },
        { id: 'b1', data: { todoId: 'b' } },
      ],
    });

    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;

        return useChildIds(subtasks, 'a');
      },
      { wrapper: wrapperFor(scope) },
    );
    const initial = result.current;

    expect(initial).toEqual(['a1']);

    await act(async () => {
      await allSettled(Subtasks.events.toggled, {
        scope,
        params: { id: 'a1' },
      });
      await allSettled(Subtasks.create, {
        scope,
        params: { id: 'b2', data: { todoId: 'b' } },
      });
    });

    expect(renders).toBe(1);
    expect(result.current).toBe(initial);

    await act(async () => {
      await allSettled(Subtasks.create, {
        scope,
        params: { id: 'a2', data: { todoId: 'a' } },
      });
    });

    expect(result.current).toEqual(['a1', 'a2']);
  });

  test('без родителя — пустой список', () => {
    const { result } = renderHook(() => useChildIds(subtasks, null), {
      wrapper: wrapperFor(fork()),
    });

    expect(result.current).toEqual([]);
  });
});

describe('useUnionInstance', () => {
  test('отдаёт экземпляр с ключом модели и не реагирует на чужие записи', async () => {
    const scope = fork();

    await allSettled(Adults.create, {
      scope,
      params: { id: 'p1', data: { passport: '42' } },
    });
    await allSettled(Kids.create, { scope, params: { id: 'p1' } });

    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;

        return useUnionInstance(passengers, { kind: 'adult', id: 'p1' });
      },
      { wrapper: wrapperFor(scope) },
    );
    const initial = result.current;

    expect(initial).toEqual({
      kind: 'adult',
      id: 'p1',
      state: { passport: '42' },
    });

    await act(async () => {
      await allSettled(Kids.events.aged, {
        scope,
        params: { id: 'p1', payload: 9 },
      });
    });

    expect(renders).toBe(1);
    expect(result.current).toBe(initial);
  });

  test('для отсутствующего экземпляра — undefined', () => {
    const { result } = renderHook(
      () => useUnionInstance(passengers, { kind: 'kid', id: 'missing' }),
      { wrapper: wrapperFor(fork()) },
    );

    expect(result.current).toBeUndefined();
  });
});

describe('useChildren', () => {
  const seed = async () => {
    const scope = fork();

    await allSettled(Subtasks.create, {
      scope,
      params: [
        { id: 'a1', data: { todoId: 'a' } },
        { id: 'a2', data: { todoId: 'a', done: true } },
        { id: 'b1', data: { todoId: 'b' } },
      ],
    });

    return scope;
  };

  test('отдаёт детей своего родителя и сохраняет ссылку, пока они не менялись', async () => {
    const scope = await seed();
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;

        return useChildren(subtasks, 'a');
      },
      { wrapper: wrapperFor(scope) },
    );
    const initial = result.current;

    expect(initial).toEqual([
      { todoId: 'a', done: false },
      { todoId: 'a', done: true },
    ]);

    await act(async () => {
      await allSettled(Subtasks.events.toggled, {
        scope,
        params: { id: 'b1' },
      });
    });

    expect(renders).toBe(1);
    expect(result.current).toBe(initial);

    await act(async () => {
      await allSettled(Subtasks.events.toggled, {
        scope,
        params: { id: 'a1' },
      });
    });

    expect(result.current.map(subtask => subtask.done)).toEqual([true, true]);
  });

  test('селектор: перерисовка только при смене выбранного значения', async () => {
    const scope = await seed();
    const countDone = (children: Array<{ done: boolean }>) =>
      children.filter(subtask => subtask.done).length;
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;

        return useChildren(subtasks, 'a', countDone);
      },
      { wrapper: wrapperFor(scope) },
    );

    expect(result.current).toBe(1);

    await act(async () => {
      await allSettled(Subtasks.update, {
        scope,
        params: { id: 'a1', data: { todoId: 'a' } },
      });
      await allSettled(Subtasks.events.toggled, {
        scope,
        params: { id: 'b1' },
      });
    });

    expect(renders).toBe(1);

    await act(async () => {
      await allSettled(Subtasks.events.toggled, {
        scope,
        params: { id: 'a1' },
      });
    });

    expect(result.current).toBe(2);
    expect(renders).toBe(2);
  });
});

describe('useResolvedId', () => {
  test('отдаёт настоящий id и следует за алиасами', async () => {
    const todoAliases = aliases(Todos);
    const scope = fork();

    await allSettled(Todos.create, {
      scope,
      params: { id: 'server-1', data: { title: 'One' } },
    });

    const { result } = renderHook(
      () => useInstance(Todos, useResolvedId(todoAliases, 'route-1')),
      { wrapper: wrapperFor(scope) },
    );

    expect(result.current).toBeUndefined();

    await act(async () => {
      await allSettled(todoAliases.add, {
        scope,
        params: { alias: 'route-1', id: 'server-1' },
      });
    });

    expect(result.current).toEqual({ title: 'One' });
  });
});
