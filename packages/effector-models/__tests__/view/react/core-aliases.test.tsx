/** @vitest-environment jsdom */

import { act, cleanup, renderHook } from '@testing-library/react';
import { allSettled, fork, type Scope } from 'effector';
import { Provider } from 'effector-react';
import type { PropsWithChildren } from 'react';
import { afterEach, describe, expect, test } from 'vitest';

import { child, collection, union } from '../../compat';
import {
  useChildIds,
  useChildren,
  useInstance,
  useCollection,
  useUnionInstance,
} from '../../compat/react';

const Chats = collection({
  name: 'car-chats',
  defaults: { title: '' },
  events: {
    renamed: (chat, title: string) => ({ ...chat, title }),
  },
});
const Messages = collection({
  name: 'car-messages',
  defaults: { chatId: '', text: '' },
});
const messages = child({ parent: Chats, children: Messages, key: 'chatId' });
const Bots = collection({ name: 'car-bots', defaults: { title: '' } });
const dialogs = union({ chat: Chats, bot: Bots });

const wrapperFor =
  (scope: Scope) =>
  ({ children }: PropsWithChildren) => (
    <Provider value={scope}>{children}</Provider>
  );

const seed = async () => {
  const scope = fork();

  await allSettled(Chats.create, {
    scope,
    params: [
      { id: 'server-1', data: { title: 'One' } },
      { id: 'server-2', data: { title: 'Two' } },
    ],
  });
  await allSettled(Chats.alias, {
    scope,
    params: { alias: 'route-1', id: 'server-1' },
  });
  await allSettled(Messages.create, {
    scope,
    params: [
      { id: 'm1', data: { chatId: 'server-1', text: 'hi' } },
      { id: 'm2', data: { chatId: 'route-1', text: 'there' } },
      { id: 'm3', data: { chatId: 'server-2', text: 'other' } },
    ],
  });

  return scope;
};

afterEach(() => {
  cleanup();
});

describe('хуки и алиасы', () => {
  test('useInstance читает экземпляр по алиасу и следит за самим алиасом', async () => {
    const scope = await seed();
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;

        return useInstance(Chats, 'route-1');
      },
      { wrapper: wrapperFor(scope) },
    );

    expect(result.current).toEqual({ title: 'One' });
    expect(renders).toBe(1);

    // чужой экземпляр и чужой алиас не перерисовывают
    await act(async () => {
      await allSettled(Chats.events.renamed, {
        scope,
        params: { id: 'server-2', payload: 'Changed' },
      });
      await allSettled(Chats.alias, {
        scope,
        params: { alias: 'route-2', id: 'server-2' },
      });
    });
    expect(renders).toBe(1);

    await act(async () => {
      await allSettled(Chats.rename, {
        scope,
        params: { from: 'server-1', to: 'server-9' },
      });
    });
    expect(result.current).toEqual({ title: 'One' });

    await act(async () => {
      await allSettled(Chats.unalias, { scope, params: 'route-1' });
    });
    expect(result.current).toBeUndefined();

    await act(async () => {
      await allSettled(Chats.alias, {
        scope,
        params: { alias: 'route-1', id: 'server-2' },
      });
    });
    expect(result.current).toEqual({ title: 'Changed' });
  });

  test('useCollection: события пишут в экземпляр по алиасу', async () => {
    const scope = await seed();
    const { result } = renderHook(
      () => useCollection(Chats, 'route-1').events,
      {
        wrapper: wrapperFor(scope),
      },
    );

    act(() => {
      result.current.renamed('From hook');
    });

    expect(scope.getState(Chats.$instances)['server-1']).toEqual({
      title: 'From hook',
    });
  });

  test('useChildIds и useChildren находят детей по алиасу родителя', async () => {
    const scope = await seed();
    const { result } = renderHook(
      () => ({
        ids: useChildIds(messages, 'route-1'),
        texts: useChildren(messages, 'route-1', items =>
          items.map(item => item.text).join(' '),
        ),
      }),
      { wrapper: wrapperFor(scope) },
    );

    expect(result.current).toEqual({ ids: ['m1', 'm2'], texts: 'hi there' });

    await act(async () => {
      await allSettled(Chats.delete, { scope, params: 'route-1' });
    });

    expect(result.current).toEqual({ ids: [], texts: '' });
    expect(Object.keys(scope.getState(Messages.$instances))).toEqual(['m3']);
  });

  test('useUnionInstance принимает алиас и возвращает настоящий id', async () => {
    const scope = await seed();
    const { result } = renderHook(
      () => useUnionInstance(dialogs, { kind: 'chat', id: 'route-1' }),
      { wrapper: wrapperFor(scope) },
    );

    expect(result.current).toEqual({
      kind: 'chat',
      id: 'server-1',
      state: { title: 'One' },
    });
  });
});
