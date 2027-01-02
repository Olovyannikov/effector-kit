/** @vitest-environment jsdom */

import { act, cleanup, renderHook } from '@testing-library/react';
import { allSettled, fork, type Scope } from 'effector';
import { Provider } from 'effector-react';
import type { PropsWithChildren } from 'react';
import { afterEach, describe, expect, expectTypeOf, test } from 'vitest';

import { child, collection, union } from '../../compat';
import { childrenOf, useCollection } from '../../compat/react';

interface Subtask {
  todoId: string;
  done: boolean;
}

const Todos = collection({
  name: 'um-todos',
  defaults: { title: '', completed: false },
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    renamed: (todo, title: string) => ({ ...todo, title }),
  },
});
const Subtasks = collection({
  name: 'um-subtasks',
  defaults: { todoId: '', done: false } as Subtask,
  events: {
    toggled: subtask => ({ ...subtask, done: !subtask.done }),
  },
});
const subtasks = child({ parent: Todos, children: Subtasks, key: 'todoId' });

const countDone = (items: Subtask[]) => items.filter(item => item.done).length;

const wrapperFor =
  (scope: Scope) =>
  ({ children }: PropsWithChildren) => (
    <Provider value={scope}>{children}</Provider>
  );

const seed = async () => {
  const scope = fork();

  await allSettled(Todos.create, {
    scope,
    params: [
      { id: 'a', data: { title: 'A' } },
      { id: 'b', data: { title: 'B' } },
    ],
  });
  await allSettled(Subtasks.create, {
    scope,
    params: [
      { id: 'a1', data: { todoId: 'a', done: true } },
      { id: 'a2', data: { todoId: 'a' } },
      { id: 'b1', data: { todoId: 'b' } },
    ],
  });

  return scope;
};

afterEach(() => {
  cleanup();
});

describe('useCollection', () => {
  test('состояние, события, запись и удаление одного экземпляра', async () => {
    const scope = await seed();
    const { result } = renderHook(() => useCollection(Todos, 'a'), {
      wrapper: wrapperFor(scope),
    });

    expect(result.current.id).toBe('a');
    expect(result.current.exists).toBe(true);
    expect(result.current.state).toEqual({ title: 'A', completed: false });

    act(() => {
      result.current.events.toggled();
      result.current.events.renamed('Renamed');
    });
    expect(result.current.state).toEqual({ title: 'Renamed', completed: true });

    act(() => {
      result.current.update({ title: 'Updated' });
    });
    expect(result.current.state?.title).toBe('Updated');

    act(() => {
      result.current.remove();
    });
    expect(result.current.exists).toBe(false);
    expect(result.current.state).toBeUndefined();
    expect(Object.keys(scope.getState(Subtasks.$instances))).toEqual(['b1']);
  });

  test('связи: id детей, сами дети и агрегат', async () => {
    const scope = await seed();
    const { result } = renderHook(
      () =>
        useCollection(Todos, 'a', {
          subtaskIds: subtasks,
          items: childrenOf(subtasks),
          done: childrenOf(subtasks, countDone),
        }),
      { wrapper: wrapperFor(scope) },
    );

    expect(result.current.subtaskIds).toEqual(['a1', 'a2']);
    expect(result.current.items).toEqual([
      { todoId: 'a', done: true },
      { todoId: 'a', done: false },
    ]);
    expect(result.current.done).toBe(1);

    expectTypeOf(result.current.subtaskIds).toEqualTypeOf<string[]>();
    expectTypeOf(result.current.items).toEqualTypeOf<Subtask[]>();
    expectTypeOf(result.current.done).toEqualTypeOf<number>();
    expectTypeOf(result.current.events.renamed).parameters.toEqualTypeOf<
      [payload: string]
    >();

    await act(async () => {
      await allSettled(Subtasks.events.toggled, {
        scope,
        params: { id: 'a2' },
      });
    });
    expect(result.current.done).toBe(2);
  });

  test('перерисовывает только при смене своего экземпляра и запрошенного из связей', async () => {
    const scope = await seed();
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;

        return useCollection(Todos, 'a', {
          subtaskIds: subtasks,
          done: childrenOf(subtasks, countDone),
        });
      },
      { wrapper: wrapperFor(scope) },
    );
    const first = result.current;

    await act(async () => {
      // чужая задача, чужая подзадача
      await allSettled(Todos.events.toggled, { scope, params: { id: 'b' } });
      await allSettled(Subtasks.events.toggled, {
        scope,
        params: { id: 'b1' },
      });
      // своя подзадача, но счётчик выполненных не меняется: true → true
      await allSettled(Subtasks.update, {
        scope,
        params: { id: 'a1', data: { done: true } },
      });
    });

    expect(renders).toBe(1);
    expect(result.current).toBe(first);

    await act(async () => {
      await allSettled(Todos.events.toggled, { scope, params: { id: 'a' } });
    });

    expect(renders).toBe(2);
    // действия сохраняют ссылки, пока не сменился id
    expect(result.current.events).toBe(first.events);
    expect(result.current.update).toBe(first.update);
    expect(result.current.subtaskIds).toBe(first.subtaskIds);
  });

  test('алиас: читает и пишет в настоящий экземпляр, id в результате — настоящий', async () => {
    const scope = await seed();

    await allSettled(Todos.alias, {
      scope,
      params: { alias: 'route', id: 'a' },
    });

    const { result } = renderHook(
      () => useCollection(Todos, 'route', { subtaskIds: subtasks }),
      { wrapper: wrapperFor(scope) },
    );

    expect(result.current.id).toBe('a');
    expect(result.current.subtaskIds).toEqual(['a1', 'a2']);

    act(() => {
      result.current.events.toggled();
    });
    expect(scope.getState(Todos.$instances).a?.completed).toBe(true);
  });

  test('без id ничего не читает и не пишет', async () => {
    const scope = await seed();
    const before = scope.getState(Todos.$instances);
    const { result } = renderHook(
      () => useCollection(Todos, null, { subtaskIds: subtasks }),
      { wrapper: wrapperFor(scope) },
    );

    act(() => {
      result.current.events.toggled();
      result.current.update({ title: 'Nobody' });
      result.current.remove();
    });

    expect(result.current).toMatchObject({
      id: null,
      exists: false,
      state: undefined,
      subtaskIds: [],
    });
    expect(scope.getState(Todos.$instances)).toBe(before);
  });

  test('занятые имена связям давать нельзя', () => {
    // @ts-expect-error `state` занят самим хуком
    const broken = () => useCollection(Todos, 'a', { state: subtasks });

    expect(broken).toBeTypeOf('function');
  });
});

const Adults = collection({
  name: 'um-adults',
  defaults: { name: '', passport: '' },
  events: {
    passportChanged: (adult, passport: string) => ({ ...adult, passport }),
  },
});
const Kids = collection({
  name: 'um-kids',
  defaults: { name: '', age: 5 },
  events: {
    aged: (kid, age: number) => ({ ...kid, age }),
    reset: kid => ({ ...kid, age: 5 }),
  },
});
const passengers = union({ adult: Adults, kid: Kids });

const seedPassengers = async () => {
  const scope = fork();

  await allSettled(passengers.create, {
    scope,
    params: [
      { kind: 'adult', id: 'a1', data: { name: 'Ann' } },
      { kind: 'kid', id: 'k1', data: { name: 'Kit' } },
    ],
  });

  return scope;
};

describe('useCollection с объединением', () => {
  test('по kind сужаются состояние и события своей модели', async () => {
    const scope = await seedPassengers();
    const { result } = renderHook(
      () => useCollection(passengers, { kind: 'kid', id: 'k1' }),
      { wrapper: wrapperFor(scope) },
    );
    const view = result.current;

    if (view?.kind !== 'kid') {
      throw new Error('expected a kid');
    }

    expectTypeOf(view.state).toEqualTypeOf<{ name: string; age: number }>();
    expectTypeOf(view.events.aged).parameters.toEqualTypeOf<
      [payload: number]
    >();
    expectTypeOf(view.events.reset).parameters.toEqualTypeOf<
      [payload?: undefined]
    >();
    // @ts-expect-error у ребёнка нет события взрослого
    expect(view.events.passportChanged).toBeUndefined();

    act(() => {
      view.events.aged(9);
    });
    expect(result.current?.state).toEqual({ name: 'Kit', age: 9 });

    act(() => {
      result.current?.update({ name: 'Kate' });
    });
    expect(scope.getState(Kids.$instances).k1).toEqual({
      name: 'Kate',
      age: 9,
    });
    // действия сохраняют ссылки, пока ссылка на экземпляр та же
    expect(result.current?.events).toBe(view.events);

    act(() => {
      result.current?.remove();
    });
    expect(result.current).toBeUndefined();
    expect(scope.getState(Adults.$instances)).toEqual({
      a1: { name: 'Ann', passport: '' },
    });
  });

  test('смена ссылки переключает модель; алиас даёт настоящий id; чужие записи не перерисовывают', async () => {
    const scope = await seedPassengers();

    await allSettled(Adults.alias, {
      scope,
      params: { alias: 'me', id: 'a1' },
    });

    let renders = 0;
    const { result, rerender } = renderHook(
      ({ kind, id }: { kind: 'adult' | 'kid'; id: string }) => {
        renders += 1;

        return useCollection(passengers, { kind, id });
      },
      {
        wrapper: wrapperFor(scope),
        initialProps: { kind: 'adult', id: 'me' },
      },
    );

    expect(result.current).toMatchObject({ kind: 'adult', id: 'a1' });

    await act(async () => {
      await allSettled(Kids.events.aged, {
        scope,
        params: { id: 'k1', payload: 7 },
      });
    });
    expect(renders).toBe(1);

    act(() => {
      if (result.current?.kind === 'adult') {
        result.current.events.passportChanged('1234');
      }
    });
    expect(scope.getState(Adults.$instances).a1?.passport).toBe('1234');

    rerender({ kind: 'kid', id: 'k1' });
    expect(result.current).toMatchObject({
      kind: 'kid',
      id: 'k1',
      state: { name: 'Kit', age: 7 },
    });

    rerender({ kind: 'kid', id: 'nobody' });
    expect(result.current).toBeUndefined();
  });
});
