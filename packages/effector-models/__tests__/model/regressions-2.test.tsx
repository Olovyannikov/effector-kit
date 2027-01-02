import { allSettled, createEvent, createWatch, fork, sample } from 'effector';
import { describe, expect, test } from 'vitest';

import { child, collection, ref, union } from '../compat';

// Регрессионные тесты второго ревью ядра: названия описывают ошибку до исправления.

let counter = 0;
const uniq = (name: string) => `r2-${name}-${counter++}`;

describe('дерево: реакция на собственный факт выполняется внутри той же записи', () => {
  test('дерево: clear и create тех же id в одном такте — каскад удаляет новые узлы', async () => {
    const N = collection({
      name: uniq('n'),
      defaults: { parentId: null as string | null },
    });
    child({ parent: N, children: N, key: 'parentId' });
    const tree = [{ id: 'root' }, { id: 'kid', data: { parentId: 'root' } }];
    const reload = createEvent();
    const cleared = N.clear.prepend(() => {});
    const filled = N.create.prepend(() => tree);
    sample({ clock: reload, target: [cleared, filled] });
    const scope = fork();
    await allSettled(N.create, { scope, params: tree });

    await allSettled(reload, { scope });

    expect(scope.getState(N.$ids)).toEqual(['root', 'kid']);
  });
});

describe('факты и повторная запись того же объекта состояния', () => {
  test('восстановление сохранённого $state повторяет факт renamed', async () => {
    const P = collection({ name: uniq('p'), defaults: { n: 0 } });
    const scope = fork();
    const facts: unknown[] = [];
    createWatch({ unit: P.renamed, scope, fn: item => facts.push(item) });
    await allSettled(P.create, { scope, params: { id: 'a' } });
    await allSettled(P.rename, { scope, params: { from: 'a', to: 'b' } });
    const snapshot = scope.getState(P.$state);
    await allSettled(P.update, { scope, params: { id: 'b', data: { n: 1 } } });

    await allSettled(P.restore, { scope, params: snapshot });

    expect(facts).toEqual([{ from: 'a', to: 'b' }]);
  });
});

describe('инварианты', () => {
  test('id "__proto__": ids и instances расходятся', async () => {
    const M = collection({ name: uniq('m'), defaults: { n: 0 } });
    const scope = fork();
    await allSettled(M.create, { scope, params: { id: '__proto__' } });
    await allSettled(M.create, { scope, params: { id: '__proto__' } });

    const { ids, instances } = scope.getState(M.$state);
    expect(ids).toEqual(Object.keys(instances));
  });

  test('upsert "__proto__"', async () => {
    const M = collection({ name: uniq('m'), defaults: { n: 0 } });
    const scope = fork();
    await allSettled(M.upsert, { scope, params: { id: '__proto__' } });
    const { ids, instances } = scope.getState(M.$state);
    expect(ids).toEqual(Object.keys(instances));
  });
});

describe('ref на union', () => {
  test('rename цели теряет остальные поля ссылки', async () => {
    const A = collection({ name: uniq('a'), defaults: { n: 0 } });
    const K = collection({ name: uniq('k'), defaults: { n: 0 } });
    const people = union({ adult: A, kid: K });
    type Seat = { kind: 'adult' | 'kid'; id: string; seat: number };
    const B = collection({ name: uniq('b'), defaults: { list: [] as Seat[] } });
    ref({ from: B, field: 'list', to: people });
    const scope = fork();
    await allSettled(A.create, { scope, params: { id: 'a1' } });
    await allSettled(B.create, {
      scope,
      params: {
        id: 'b',
        data: { list: [{ kind: 'adult', id: 'a1', seat: 7 }] },
      },
    });

    await allSettled(A.rename, { scope, params: { from: 'a1', to: 'a2' } });

    expect(scope.getState(B.$instances).b!.list).toEqual([
      { kind: 'adult', id: 'a2', seat: 7 },
    ]);
  });
});

describe('после второго ревью', () => {
  test('удаление ветки дерева — один факт deleted со всеми id', async () => {
    const N = collection({
      name: 'r2-tree-fact',
      defaults: { parentId: null as string | null },
    });
    child({ parent: N, children: N, key: 'parentId' });
    const scope = fork();
    const facts: string[][] = [];
    createWatch({ unit: N.deleted, scope, fn: ids => facts.push(ids) });
    await allSettled(N.create, {
      scope,
      params: [
        { id: 'root' },
        { id: 'a', data: { parentId: 'root' } },
        { id: 'a1', data: { parentId: 'a' } },
        { id: 'other' },
      ],
    });

    await allSettled(N.delete, { scope, params: 'root' });

    expect(facts).toEqual([['root', 'a', 'a1']]);
    expect(scope.getState(N.$ids)).toEqual(['other']);
  });

  test('две связи ref из одной модели на одну цель работают обе', async () => {
    const T = collection({ name: 'r2-two-refs-t', defaults: { t: '' } });
    const F = collection({
      name: 'r2-two-refs-f',
      defaults: { one: null as string | null, many: [] as string[] },
    });
    ref({ from: F, field: 'one', to: T });
    ref({ from: F, field: 'many', to: T });
    const scope = fork();
    await allSettled(T.create, { scope, params: [{ id: 'a' }, { id: 'b' }] });
    await allSettled(F.create, {
      scope,
      params: { id: 'f', data: { one: 'a', many: ['a', 'b'] } },
    });

    await allSettled(T.rename, { scope, params: { from: 'b', to: 'c' } });
    await allSettled(T.delete, { scope, params: 'a' });

    expect(scope.getState(F.$instances).f).toEqual({ one: null, many: ['c'] });
  });

  test('алиас и родитель с id "__proto__" не трогают прототипы', async () => {
    const P = collection({ name: 'r2-proto-p', defaults: { t: '' } });
    const C = collection({ name: 'r2-proto-c', defaults: { pid: '' } });
    const rel = child({ parent: P, children: C, key: 'pid' });
    const scope = fork();
    await allSettled(P.create, { scope, params: { id: 'real' } });
    await allSettled(P.alias, {
      scope,
      params: { alias: '__proto__', id: 'real' },
    });
    await allSettled(C.create, {
      scope,
      params: { id: 'c1', data: { pid: '__proto__' } },
    });

    expect(Object.keys(scope.getState(P.$aliases))).toEqual(['__proto__']);
    expect(scope.getState(rel.$idsByParent).real).toEqual(['c1']);
    expect(({} as Record<string, unknown>).c1).toBeUndefined();
    expect(Array.isArray(Object.prototype)).toBe(false);

    await allSettled(P.delete, { scope, params: '__proto__' });

    expect(scope.getState(C.$instances)).toEqual({});
  });
});

describe('связь между двумя моделями и команды того же такта', () => {
  const createBoard = () => {
    const Lists = collection({ name: uniq('lists'), defaults: { title: '' } });
    const Cards = collection({
      name: uniq('cards'),
      defaults: { listId: '', title: '' },
    });
    const Boards = collection({
      name: uniq('boards'),
      defaults: {
        active: null as string | null,
        pinned: [] as string[],
        title: '',
      },
    });
    child({ parent: Lists, children: Cards, key: 'listId' });
    ref({ from: Boards, field: 'active', to: Lists });
    ref({ from: Boards, field: 'pinned', to: Lists });

    return { Lists, Cards, Boards };
  };

  const seedBoard = async ({
    Lists,
    Cards,
    Boards,
  }: ReturnType<typeof createBoard>) => {
    const scope = fork();

    await allSettled(Lists.create, {
      scope,
      params: [{ id: 'inbox' }, { id: 'done' }],
    });
    await allSettled(Cards.create, {
      scope,
      params: [
        { id: 'old-1', data: { listId: 'inbox' } },
        { id: 'old-2', data: { listId: 'done' } },
      ],
    });
    await allSettled(Boards.create, {
      scope,
      params: { id: 'b', data: { active: 'inbox', pinned: ['inbox', 'done'] } },
    });

    return scope;
  };

  test('перезагрузка данных одним sample: новые дети и ссылки не страдают от удаления старых', async () => {
    const board = createBoard();
    const { Lists, Cards, Boards } = board;
    const reloaded = createEvent();

    // Сервер вернул те же id списков — всё пересоздаётся одним sample.
    sample({
      clock: reloaded,
      target: [
        Lists.clear,
        Lists.create.prepend(() => [{ id: 'inbox' }, { id: 'done' }]),
        Cards.create.prepend(() => [
          { id: 'new-1', data: { listId: 'inbox' } },
          { id: 'new-2', data: { listId: 'done' } },
        ]),
        Boards.create.prepend(() => ({
          id: 'b',
          data: { active: 'done', pinned: ['inbox'] },
        })),
      ],
    });

    const scope = await seedBoard(board);

    await allSettled(reloaded, { scope });

    // старые карточки ушли каскадом, новые на месте
    expect(scope.getState(Cards.$ids)).toEqual(['new-1', 'new-2']);
    expect(scope.getState(Boards.$instances).b).toEqual({
      active: 'done',
      pinned: ['inbox'],
      title: '',
    });
  });

  test('delete и create родителя с новым ребёнком в одном такте', async () => {
    const board = createBoard();
    const { Lists, Cards } = board;
    const go = createEvent();

    sample({
      clock: go,
      target: [
        Lists.delete.prepend(() => 'inbox'),
        Lists.create.prepend(() => ({ id: 'inbox' })),
        Cards.create.prepend(() => ({ id: 'new', data: { listId: 'inbox' } })),
      ],
    });

    const scope = await seedBoard(board);

    await allSettled(go, { scope });

    expect(scope.getState(Cards.$ids)).toEqual(['old-2', 'new']);
  });

  test('ссылка, не тронутая после удаления цели, очищается, даже если экземпляр меняли', async () => {
    const board = createBoard();
    const { Lists, Boards } = board;
    const go = createEvent();

    sample({
      clock: go,
      target: [
        Lists.delete.prepend(() => 'inbox'),
        // запись в другое поле не делает ссылку «новой»
        Boards.update.prepend(() => ({ id: 'b', data: { title: 'Renamed' } })),
      ],
    });

    const scope = await seedBoard(board);

    await allSettled(go, { scope });

    expect(scope.getState(Boards.$instances).b).toEqual({
      active: null,
      pinned: ['done'],
      title: 'Renamed',
    });
  });

  test('rename родителя и новый ребёнок со старым id в одном такте', async () => {
    const board = createBoard();
    const { Lists, Cards } = board;
    const go = createEvent();

    sample({
      clock: go,
      target: [
        Lists.rename.prepend(() => ({ from: 'inbox', to: 'archive' })),
        Lists.create.prepend(() => ({ id: 'inbox' })),
        Cards.create.prepend(() => ({ id: 'new', data: { listId: 'inbox' } })),
      ],
    });

    const scope = await seedBoard(board);

    await allSettled(go, { scope });

    expect(scope.getState(Cards.$instances)).toMatchObject({
      'old-1': { listId: 'archive' },
      new: { listId: 'inbox' },
    });
  });
});
