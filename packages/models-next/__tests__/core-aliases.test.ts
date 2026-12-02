import { allSettled, createWatch, fork, serialize } from 'effector';
import { describe, expect, test } from 'vitest';

import { aliases, child, model, ref, union } from '../lib';

const createChats = (name: string) =>
  model({
    name,
    defaults: { title: '', unread: 0 },
    events: {
      renamed: (chat, title: string) => ({ ...chat, title }),
      received: chat => ({ ...chat, unread: chat.unread + 1 }),
    },
  });

const seed = async (Chats: ReturnType<typeof createChats>) => {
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

  return scope;
};

describe('алиасы в ядре модели', () => {
  test('события экземпляра и update принимают алиас', async () => {
    const Chats = createChats('core-alias-write');
    const scope = await seed(Chats);

    await allSettled(Chats.events.renamed, {
      scope,
      params: { id: 'route-1', payload: 'Renamed' },
    });
    await allSettled(Chats.update, {
      scope,
      params: { id: ['route-1', 'server-2'], data: { unread: 5 } },
    });

    expect(scope.getState(Chats.$instances)).toEqual({
      'server-1': { title: 'Renamed', unread: 5 },
      'server-2': { title: 'Two', unread: 5 },
    });
  });

  test('id и его алиас в одном списке — одна запись', async () => {
    const Chats = createChats('core-alias-dedupe');
    const scope = await seed(Chats);

    await allSettled(Chats.events.received, {
      scope,
      params: { id: ['server-1', 'route-1'] },
    });

    expect(scope.getState(Chats.$instances)['server-1']?.unread).toBe(1);
  });

  test('upsert по алиасу дополняет экземпляр, create — вытесняет алиас', async () => {
    const Chats = createChats('core-alias-upsert');
    const scope = await seed(Chats);

    await allSettled(Chats.upsert, {
      scope,
      params: { id: 'route-1', data: { unread: 3 } },
    });

    expect(scope.getState(Chats.$instances)).toEqual({
      'server-1': { title: 'One', unread: 3 },
      'server-2': { title: 'Two', unread: 0 },
    });

    await allSettled(Chats.create, {
      scope,
      params: { id: 'route-1', data: { title: 'Real' } },
    });

    expect(scope.getState(Chats.$aliases)).toEqual({});
    expect(scope.getState(Chats.$instances)['route-1']).toEqual({
      title: 'Real',
      unread: 0,
    });
  });

  test('delete по алиасу удаляет экземпляр; deleted — настоящие id и их алиасы', async () => {
    const Chats = createChats('core-alias-delete');
    const scope = await seed(Chats);
    const facts: string[][] = [];

    createWatch({ unit: Chats.deleted, scope, fn: ids => facts.push(ids) });

    await allSettled(Chats.delete, { scope, params: ['route-1', 'nobody'] });
    await allSettled(Chats.delete, { scope, params: 'nobody' });

    expect(Object.keys(scope.getState(Chats.$instances))).toEqual(['server-2']);
    expect(scope.getState(Chats.$aliases)).toEqual({});
    expect(facts).toEqual([['server-1', 'route-1']]);

    await allSettled(Chats.alias, {
      scope,
      params: { alias: 'route-2', id: 'server-2' },
    });
    await allSettled(Chats.clear, { scope });

    expect(scope.getState(Chats.$aliases)).toEqual({});
  });

  test('rename по алиасу переносит экземпляр, алиасы переезжают следом', async () => {
    const Chats = createChats('core-alias-rename');
    const scope = await seed(Chats);
    const facts: unknown[] = [];

    createWatch({ unit: Chats.renamed, scope, fn: fact => facts.push(fact) });

    await allSettled(Chats.rename, {
      scope,
      params: { from: 'route-1', to: 'server-9' },
    });

    expect(Object.keys(scope.getState(Chats.$instances)).sort()).toEqual([
      'server-2',
      'server-9',
    ]);
    expect(scope.getState(Chats.$aliases)).toEqual({ 'route-1': 'server-9' });
    expect(facts).toEqual([{ from: 'server-1', to: 'server-9' }]);
  });

  test('rename на собственный id ничего не меняет, на алиас — вытесняет его', async () => {
    const Chats = createChats('core-alias-rename-self');
    const scope = await seed(Chats);
    const before = scope.getState(Chats.$instances);

    await allSettled(Chats.rename, {
      scope,
      params: { from: 'route-1', to: 'server-1' },
    });
    await allSettled(Chats.rename, {
      scope,
      params: { from: 'server-2', to: 'server-2' },
    });

    expect(scope.getState(Chats.$instances)).toBe(before);
    expect(scope.getState(Chats.$aliases)).toEqual({ 'route-1': 'server-1' });

    await allSettled(Chats.rename, {
      scope,
      params: { from: 'server-1', to: 'route-1' },
    });

    expect(scope.getState(Chats.$instances)['route-1']?.title).toBe('One');
    expect(scope.getState(Chats.$aliases)).toEqual({});
  });

  test('missed сообщает id, который не нашёлся ни как экземпляр, ни как алиас', async () => {
    const Chats = createChats('core-alias-missed');
    const scope = await seed(Chats);
    const missed: unknown[] = [];

    createWatch({ unit: Chats.missed, scope, fn: item => missed.push(item) });

    await allSettled(Chats.events.received, {
      scope,
      params: { id: ['route-1', 'nobody'] },
    });
    await allSettled(Chats.unalias, { scope, params: 'route-1' });
    await allSettled(Chats.events.received, {
      scope,
      params: { id: 'route-1' },
    });

    expect(missed).toEqual([
      { action: 'received', ids: ['nobody'] },
      { action: 'received', ids: ['route-1'] },
    ]);
    expect(scope.getState(Chats.$instances)['server-1']?.unread).toBe(1);
  });

  test('алиасы сериализуются и гидрируются вместе с экземплярами', async () => {
    const Chats = createChats('core-alias-ssr');
    const server = await seed(Chats);
    const values = serialize(server);

    expect(values['effector-models:core-alias-ssr:aliases']).toEqual({
      'route-1': 'server-1',
    });

    const client = fork({ values });

    await allSettled(Chats.events.renamed, {
      scope: client,
      params: { id: 'route-1', payload: 'Hydrated' },
    });

    expect(client.getState(Chats.$instances)['server-1']?.title).toBe(
      'Hydrated',
    );
  });

  test('модель без алиасов не добавляет их стор в serialize', async () => {
    const Chats = createChats('core-alias-clean');
    const scope = fork();

    await allSettled(Chats.create, { scope, params: { id: 'a' } });
    await allSettled(Chats.rename, { scope, params: { from: 'a', to: 'b' } });
    await allSettled(Chats.delete, { scope, params: 'b' });
    await allSettled(Chats.clear, { scope });

    expect(Object.keys(serialize(scope))).toEqual([
      'effector-models:core-alias-clean',
    ]);
  });

  test('обёртка aliases() из alpha.2 работает поверх ядра', async () => {
    const Chats = createChats('core-alias-compat');
    const legacy = aliases(Chats);
    const scope = await seed(Chats);

    await allSettled(legacy.add, {
      scope,
      params: { alias: 'draft-1', id: 'route-1' },
    });
    await allSettled(legacy.resolved(Chats.events.renamed), {
      scope,
      params: { id: 'draft-1', payload: 'Legacy' },
    });
    await allSettled(legacy.remove, { scope, params: 'route-1' });

    expect(scope.getState(legacy.$aliases)).toEqual({ 'draft-1': 'server-1' });
    expect(scope.getState(Chats.$instances)['server-1']?.title).toBe('Legacy');
  });
});

describe('алиасы и связи', () => {
  const createBoard = (name: string) => {
    const Lists = model({ name: `${name}-lists`, defaults: { title: '' } });
    const Cards = model({
      name: `${name}-cards`,
      defaults: { listId: '', title: '' },
    });
    const Boards = model({
      name: `${name}-boards`,
      defaults: {
        activeList: null as string | null,
        lists: [] as string[],
      },
    });
    const cards = child({ parent: Lists, model: Cards, key: 'listId' });

    ref({ from: Boards, field: 'activeList', to: Lists });
    ref({ from: Boards, field: 'lists', to: Lists });

    return { Lists, Cards, Boards, cards };
  };

  const seedBoard = async ({
    Lists,
    Cards,
    Boards,
  }: ReturnType<typeof createBoard>) => {
    const scope = fork();

    await allSettled(Lists.create, {
      scope,
      params: [{ id: 'list-1' }, { id: 'list-2' }],
    });
    await allSettled(Lists.alias, {
      scope,
      params: { alias: 'inbox', id: 'list-1' },
    });
    await allSettled(Cards.create, {
      scope,
      params: [
        { id: 'c1', data: { listId: 'list-1' } },
        // ребёнок хранит алиас родителя
        { id: 'c2', data: { listId: 'inbox' } },
        { id: 'c3', data: { listId: 'list-2' } },
      ],
    });
    await allSettled(Boards.create, {
      scope,
      params: {
        id: 'board',
        data: { activeList: 'inbox', lists: ['inbox', 'list-1', 'list-2'] },
      },
    });

    return scope;
  };

  test('child: дети по алиасу родителя лежат в индексе под настоящим id', async () => {
    const board = createBoard('core-alias-index');
    const scope = await seedBoard(board);

    expect(scope.getState(board.cards.$idsByParent)).toEqual({
      'list-1': ['c1', 'c2'],
      'list-2': ['c3'],
    });

    await allSettled(board.Lists.rename, {
      scope,
      params: { from: 'inbox', to: 'list-9' },
    });

    expect(scope.getState(board.cards.$idsByParent)).toEqual({
      'list-9': ['c1', 'c2'],
      'list-2': ['c3'],
    });
    expect(scope.getState(board.Cards.$instances).c2?.listId).toBe('inbox');
  });

  test('child и ref: удаление родителя по алиасу забирает детей и ссылки, в том числе записанные алиасом', async () => {
    const board = createBoard('core-alias-cascade');
    const scope = await seedBoard(board);

    await allSettled(board.Lists.delete, { scope, params: 'inbox' });

    expect(Object.keys(scope.getState(board.Cards.$instances))).toEqual(['c3']);
    expect(scope.getState(board.Boards.$instances).board).toEqual({
      activeList: null,
      lists: ['list-2'],
    });
  });

  test('дерево: ветка удаляется по алиасу корня', async () => {
    const Nodes = model({
      name: 'core-alias-tree',
      defaults: { parentId: null as string | null },
    });

    child({ parent: Nodes, model: Nodes, key: 'parentId' });

    const scope = fork();

    await allSettled(Nodes.create, {
      scope,
      params: [
        { id: 'root' },
        { id: 'a', data: { parentId: 'root' } },
        { id: 'a1', data: { parentId: 'a' } },
        { id: 'other' },
      ],
    });
    await allSettled(Nodes.alias, {
      scope,
      params: [
        { alias: 'home', id: 'root' },
        { alias: 'branch', id: 'a' },
      ],
    });
    await allSettled(Nodes.create, {
      scope,
      params: { id: 'a2', data: { parentId: 'branch' } },
    });
    await allSettled(Nodes.delete, { scope, params: 'home' });

    expect(Object.keys(scope.getState(Nodes.$instances))).toEqual(['other']);
    expect(scope.getState(Nodes.$aliases)).toEqual({});
  });

  test('union: удаление по ссылке с алиасом', async () => {
    const Adults = model({ name: 'core-alias-adults', defaults: { name: '' } });
    const Kids = model({ name: 'core-alias-kids', defaults: { age: 5 } });
    const passengers = union({ adult: Adults, kid: Kids });
    const scope = fork();

    await allSettled(passengers.create, {
      scope,
      params: [
        { kind: 'adult', id: 'a1' },
        { kind: 'kid', id: 'k1' },
      ],
    });
    await allSettled(Kids.alias, { scope, params: { alias: 'me', id: 'k1' } });

    expect(scope.getState(passengers.$aliases)).toEqual({
      adult: {},
      kid: { me: 'k1' },
    });

    await allSettled(passengers.delete, {
      scope,
      params: { kind: 'kid', id: 'me' },
    });

    expect(scope.getState(passengers.$instances)).toEqual({
      adult: { a1: { name: '' } },
      kid: {},
    });
  });
});
