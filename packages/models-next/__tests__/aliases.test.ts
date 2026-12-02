import { allSettled, fork, serialize } from 'effector';
import { describe, expect, test } from 'vitest';

import { aliases, model, resolveAlias } from '../lib';

const createChats = (name: string) => {
  const Chats = model({
    name,
    defaults: { title: '' },
    events: {
      renamed: (chat, title: string) => ({ ...chat, title }),
    },
  });

  return { Chats, chatAliases: aliases(Chats) };
};

const seed = async ({ Chats, chatAliases }: ReturnType<typeof createChats>) => {
  const scope = fork();

  await allSettled(Chats.create, {
    scope,
    params: [
      { id: 'server-1', data: { title: 'One' } },
      { id: 'server-2', data: { title: 'Two' } },
    ],
  });
  await allSettled(chatAliases.add, {
    scope,
    params: { alias: 'route-1', id: 'server-1' },
  });

  return scope;
};

describe('aliases', () => {
  test('алиас указывает на настоящий id, в том числе через другой алиас', async () => {
    const chats = createChats('alias-add');
    const scope = await seed(chats);

    await allSettled(chats.chatAliases.add, {
      scope,
      params: [
        { alias: 'draft-1', id: 'route-1' },
        { alias: 'nowhere', id: 'missing' },
        // настоящий id нельзя перекрыть алиасом
        { alias: 'server-2', id: 'server-1' },
      ],
    });

    const current = scope.getState(chats.chatAliases.$aliases);

    expect(current).toEqual({ 'route-1': 'server-1', 'draft-1': 'server-1' });
    expect(resolveAlias(current, 'draft-1')).toBe('server-1');
    expect(resolveAlias(current, 'server-2')).toBe('server-2');
  });

  test('resolved: событие принимает алиасы и пишет в настоящий экземпляр', async () => {
    const chats = createChats('alias-resolved');
    const renamed = chats.chatAliases.resolved(chats.Chats.events.renamed);
    const scope = await seed(chats);

    await allSettled(renamed, {
      scope,
      params: { id: ['route-1', 'server-2'], payload: 'Renamed' },
    });

    expect(scope.getState(chats.Chats.$instances)).toEqual({
      'server-1': { title: 'Renamed' },
      'server-2': { title: 'Renamed' },
    });
  });

  test('resolved(delete) удаляет экземпляр по алиасу вместе с его алиасами', async () => {
    const chats = createChats('alias-delete');
    const deleted = chats.chatAliases.resolved(
      chats.Chats.delete.prepend(({ id }: { id: string }) => id),
    );
    const scope = await seed(chats);

    await allSettled(deleted, { scope, params: { id: 'route-1' } });

    expect(Object.keys(scope.getState(chats.Chats.$instances))).toEqual([
      'server-2',
    ]);
    expect(scope.getState(chats.chatAliases.$aliases)).toEqual({});
  });

  test('удаление, очистка и переименование экземпляра ведут алиасы за собой', async () => {
    const chats = createChats('alias-lifecycle');
    const scope = await seed(chats);

    await allSettled(chats.Chats.rename, {
      scope,
      params: { from: 'server-1', to: 'server-9' },
    });
    expect(scope.getState(chats.chatAliases.$aliases)).toEqual({
      'route-1': 'server-9',
    });

    await allSettled(chats.Chats.delete, { scope, params: 'server-9' });
    expect(scope.getState(chats.chatAliases.$aliases)).toEqual({});

    await allSettled(chats.chatAliases.add, {
      scope,
      params: { alias: 'route-2', id: 'server-2' },
    });
    await allSettled(chats.Chats.clear, { scope });
    expect(scope.getState(chats.chatAliases.$aliases)).toEqual({});
  });

  test('экземпляр, созданный с id алиаса, вытесняет алиас', async () => {
    const chats = createChats('alias-create');
    const scope = await seed(chats);

    await allSettled(chats.Chats.create, {
      scope,
      params: { id: 'route-1', data: { title: 'Real' } },
    });

    expect(scope.getState(chats.chatAliases.$aliases)).toEqual({});
  });

  test('remove убирает алиас и не трогает экземпляр; стор сериализуется', async () => {
    const chats = createChats('alias-remove');
    const scope = await seed(chats);

    expect(serialize(scope)['effector-models:alias-remove:aliases']).toEqual({
      'route-1': 'server-1',
    });

    await allSettled(chats.chatAliases.remove, { scope, params: 'route-1' });

    expect(scope.getState(chats.chatAliases.$aliases)).toEqual({});
    expect(Object.keys(scope.getState(chats.Chats.$instances))).toHaveLength(2);
  });
});
