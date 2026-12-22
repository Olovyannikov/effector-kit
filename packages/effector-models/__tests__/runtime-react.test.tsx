/** @vitest-environment jsdom */
import { act, renderHook, cleanup } from '@testing-library/react';
import { allSettled, createEvent, createStore, fork } from 'effector';
import { Provider } from 'effector-react';
import { afterEach, expect, test } from 'vitest';
import { model } from '../lib';
import { useModel } from '../lib/react';

afterEach(cleanup);

test('a hook mounted before the first creation learns the commands in its provider', async () => {
  const scope = fork();
  const Rows = model(() => {
    const rename = createEvent<string>();
    const $name = createStore('').on(rename, (_, name) => name);
    return { name: $name, rename, renamed: rename.map(v => v) };
  });
  const { result } = renderHook(() => useModel(Rows, 'a'), {
    wrapper: ({ children }) => <Provider value={scope}>{children}</Provider>,
  });
  expect(result.current).toBeNull();
  const create = () =>
    act(async () => {
      await allSettled(Rows.instances.create, { scope, params: { id: 'a' } });
    });
  await create();
  expect(result.current).not.toHaveProperty('renamed');
  const rename = result.current!.rename;
  act(() => rename('hello'));
  expect(result.current?.name).toBe('hello');
  expect(result.current?.rename).toBe(rename);
  expect(Rows.instances.$ids.getState()).toEqual([]);
  await act(async () => {
    await allSettled(Rows.instances.delete, { scope, params: 'a' });
  });
  expect(result.current).toBeNull();
  await create();
  expect(result.current?.name).toBe('');
});

test('a React hook can use a nested binding made before either model exists', async () => {
  const scope = fork();
  const Groups = model(() => {
    const Rows = model(() => {
      const rename = createEvent<string>();
      const $title = createStore('').on(rename, (_, title) => title);
      return { title: $title, rename };
    });
    return { Rows };
  });
  const Rows = Groups.instances.at('g').Rows;
  const { result } = renderHook(() => useModel(Rows, 'a'), {
    wrapper: ({ children }) => <Provider value={scope}>{children}</Provider>,
  });
  expect(result.current).toBeNull();
  await act(async () => {
    await allSettled(Groups.instances.create, { scope, params: { id: 'g' } });
    await allSettled(Rows.instances.create, { scope, params: { id: 'a' } });
  });
  act(() => result.current!.rename('A'));
  expect(result.current?.title).toBe('A');
});
