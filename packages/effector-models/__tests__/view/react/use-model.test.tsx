/** @vitest-environment jsdom */

import { act, cleanup, renderHook } from '@testing-library/react';
import {
  allSettled,
  createEffect,
  createEvent,
  createStore,
  fork,
  type Scope,
  sample,
} from 'effector';
import { Provider } from 'effector-react';
import type { PropsWithChildren } from 'react';
import { afterEach, describe, expect, expectTypeOf, test } from 'vitest';

import { model } from '../../../lib';
import { useModel } from '../../../lib/view/react';

const Notes = model(
  () => {
    const renamed = createEvent<string>();
    const pinToggled = createEvent();
    const saveFx = createEffect((title: string) => title.length);
    const $title = createStore('').on(renamed, (_, title) => title);
    const $pinned = createStore(false).on(pinToggled, pinned => !pinned);
    const $saved = createStore(0).on(saveFx.doneData, (_, length) => length);

    sample({ clock: renamed, target: saveFx });

    return {
      title: $title,
      pinned: $pinned,
      saved: $saved,
      renamed,
      pinToggled,
      saveFx,
    };
  },
  { name: 'use-model-notes' },
);

const wrapperFor =
  (scope: Scope) =>
  ({ children }: PropsWithChildren) => (
    <Provider value={scope}>{children}</Provider>
  );

afterEach(() => cleanup());

const seed = async () => {
  const scope = fork();

  await allSettled(Notes.instances.create, {
    scope,
    params: [{ id: 'a' }, { id: 'b' }],
  });

  return scope;
};

describe('useModel', () => {
  test('gives the state of the instance and its events under their names', async () => {
    const scope = await seed();
    const { result } = renderHook(() => useModel(Notes, 'a'), {
      wrapper: wrapperFor(scope),
    });

    expect(result.current).toMatchObject({
      title: '',
      pinned: false,
      saved: 0,
    });

    await act(async () => {
      result.current!.renamed('Groceries');
      result.current!.pinToggled();
      await allSettled(scope);
    });

    expect(result.current).toMatchObject({
      title: 'Groceries',
      pinned: true,
      saved: 9,
    });
    // Только этот экземпляр.
    expect(scope.getState(Notes.instances.$state).b).toEqual({
      title: '',
      pinned: false,
      saved: 0,
    });
  });

  test('is null for an id that is not in the model, and follows create and delete', async () => {
    const scope = await seed();
    const { result } = renderHook(() => useModel(Notes, 'c'), {
      wrapper: wrapperFor(scope),
    });

    expect(result.current).toBeNull();

    await act(() =>
      allSettled(Notes.instances.create, { scope, params: { id: 'c' } }),
    );
    expect(result.current).toMatchObject({ title: '' });

    await act(() => allSettled(Notes.instances.delete, { scope, params: 'c' }));
    expect(result.current).toBeNull();
  });

  test('a render with the id of a destroyed instance does not throw', async () => {
    const scope = fork();

    await allSettled(Notes.instances.create, { scope, params: { id: 'gone' } });
    await allSettled(Notes.instances.delete, { scope, params: 'gone' });

    const { result } = renderHook(() => useModel(Notes, 'gone'), {
      wrapper: wrapperFor(scope),
    });

    expect(result.current).toBeNull();
  });

  test('null and undefined ids give null', async () => {
    const scope = await seed();
    const { result } = renderHook(
      ({ id }: { id: string | null | undefined }) => useModel(Notes, id),
      { wrapper: wrapperFor(scope), initialProps: { id: null } },
    );

    expect(result.current).toBeNull();
  });

  test('switches to another instance when the id changes', async () => {
    const scope = await seed();

    await allSettled(Notes.renamed, {
      scope,
      params: { id: 'b', payload: 'Books' },
    });

    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => useModel(Notes, id),
      { wrapper: wrapperFor(scope), initialProps: { id: 'a' } },
    );

    expect(result.current?.title).toBe('');
    rerender({ id: 'b' });
    expect(result.current?.title).toBe('Books');

    await act(async () => {
      result.current!.renamed('Bookshelf');
      await allSettled(scope);
    });
    expect(scope.getState(Notes.instances.$state).b?.title).toBe('Bookshelf');
    expect(scope.getState(Notes.instances.$state).a?.title).toBe('');
  });

  test('does not rerender when another instance changes', async () => {
    const scope = await seed();
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;

        return useModel(Notes, 'a');
      },
      { wrapper: wrapperFor(scope) },
    );
    const before = renders;
    const view = result.current;

    await act(() =>
      allSettled(Notes.pinToggled, { scope, params: { id: 'b' } }),
    );

    expect(renders).toBe(before);
    expect(result.current).toBe(view);
  });

  test('types', () => {
    const useNote = () => useModel(Notes, 'a');
    type View = NonNullable<ReturnType<typeof useNote>>;

    expectTypeOf<View['title']>().toEqualTypeOf<string>();
    expectTypeOf<View['pinned']>().toEqualTypeOf<boolean>();
    expectTypeOf<View['renamed']>().toEqualTypeOf<(payload: string) => void>();
    expectTypeOf<View['pinToggled']>().toEqualTypeOf<(payload: void) => void>();
    expectTypeOf<View['saveFx']>().toEqualTypeOf<(payload: string) => void>();
  });
});
