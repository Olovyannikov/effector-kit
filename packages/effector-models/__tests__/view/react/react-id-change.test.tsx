/** @vitest-environment jsdom */

import { act, cleanup, renderHook } from '@testing-library/react';
import { allSettled, fork, type Scope } from 'effector';
import { Provider } from 'effector-react';
import type { PropsWithChildren } from 'react';
import { afterEach, describe, expect, test } from 'vitest';

import { child, collection } from '../../compat';
import {
  childrenOf,
  useChildIds,
  useChildren,
  useCollection,
  useInstance,
  useResolvedId,
} from '../../compat/react';

afterEach(cleanup);

const Todos = collection({
  name: 'idc-todos',
  defaults: { title: '' },
  events: { renamed: (todo, title: string) => ({ ...todo, title }) },
});
const Subtasks = collection({
  name: 'idc-subtasks',
  defaults: { todoId: '', done: false },
});
const subtasks = child({ parent: Todos, children: Subtasks, key: 'todoId' });

const wrapperFor =
  (scope: Scope) =>
  ({ children }: PropsWithChildren) => (
    <Provider value={scope}>{children}</Provider>
  );

const seeded = () =>
  fork({
    values: [
      Todos.seed({ a: { title: 'A' }, b: { title: 'B' } }, { first: 'a' }),
      Subtasks.seed({
        a1: { todoId: 'a', done: true },
        b1: { todoId: 'b', done: false },
        b2: { todoId: 'b', done: true },
      }),
    ],
  });

describe('React-хуки при смене id', () => {
  test('useInstance с селектором читает новый экземпляр и не реагирует на прежний', async () => {
    const scope = seeded();
    let renders = 0;
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => {
        renders += 1;

        return useInstance(Todos, id, todo => todo?.title);
      },
      { wrapper: wrapperFor(scope), initialProps: { id: 'a' } },
    );

    expect(result.current).toBe('A');
    rerender({ id: 'b' });
    expect(result.current).toBe('B');

    const before = renders;

    await act(() =>
      allSettled(Todos.events.renamed, {
        scope,
        params: { id: 'a', payload: 'A2' },
      }),
    );
    expect(renders).toBe(before);
    expect(result.current).toBe('B');
  });

  test('useCollection: события и дочерние идут за новым id', async () => {
    const scope = seeded();
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) =>
        useCollection(Todos, id, {
          ids: subtasks,
          done: childrenOf(
            subtasks,
            items => items.filter(item => item.done).length,
          ),
        }),
      { wrapper: wrapperFor(scope), initialProps: { id: 'a' } },
    );

    expect(result.current.ids).toEqual(['a1']);
    rerender({ id: 'b' });
    expect(result.current.state).toEqual({ title: 'B' });
    expect(result.current.ids).toEqual(['b1', 'b2']);
    expect(result.current.done).toBe(1);

    await act(async () => {
      result.current.events.renamed('B2');
      await allSettled(scope);
    });
    expect(scope.getState(Todos.$instances)).toMatchObject({
      a: { title: 'A' },
      b: { title: 'B2' },
    });
  });

  test('useChildIds и useChildren следуют за родителем', () => {
    const scope = seeded();
    const { result, rerender } = renderHook(
      ({ id }: { id: string | null }) => ({
        ids: useChildIds(subtasks, id),
        children: useChildren(subtasks, id),
      }),
      {
        wrapper: wrapperFor(scope),
        initialProps: { id: 'a' as string | null },
      },
    );

    expect(result.current.ids).toEqual(['a1']);
    rerender({ id: 'b' });
    expect(result.current.ids).toEqual(['b1', 'b2']);
    expect(result.current.children).toHaveLength(2);
    rerender({ id: null });
    expect(result.current.ids).toEqual([]);
    expect(result.current.children).toEqual([]);
  });

  test('useResolvedId: алиас и обычный id по очереди', () => {
    const scope = seeded();
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => useResolvedId(Todos, id),
      { wrapper: wrapperFor(scope), initialProps: { id: 'first' } },
    );

    expect(result.current).toBe('a');
    rerender({ id: 'b' });
    expect(result.current).toBe('b');
    rerender({ id: 'first' });
    expect(result.current).toBe('a');
  });
});
