/** @vitest-environment jsdom */

import { act, cleanup, renderHook } from '@testing-library/react';
import {
  allSettled,
  createEvent,
  createWatch,
  fork,
  sample,
  type Scope,
} from 'effector';
import { Provider } from 'effector-react';
import type { PropsWithChildren } from 'react';
import { afterEach, describe, expect, test } from 'vitest';

import { child, collection, ref, union } from '../../compat';
import { childrenOf, useChildren, useCollection } from '../../compat/react';

afterEach(cleanup);

const wrapperFor =
  (scope: Scope) =>
  ({ children }: PropsWithChildren) => (
    <Provider value={scope}>{children}</Provider>
  );

let counter = 0;
const uniq = (name: string) => `rr-${name}-${counter++}`;

// Регрессионные тесты: каждый воспроизводит ошибку, найденную при ревью ядра.
// Комментарии к разделам описывают поведение до исправления.

// 1. Связи слушают факты модели через sample с batch (по умолчанию). Такой sample за тик
// срабатывает один раз и помнит только ПОСЛЕДНИЙ payload clock. Если факт (`deleted`, `renamed`)
// за тик приходит дважды до того, как sample связи дошёл до своей очереди, первый факт теряется.
describe('связи теряют факт, когда он приходит дважды за тик', () => {
  test('дерево + ref на себя: ссылка на удалённый корень остаётся', async () => {
    const N = collection({
      name: uniq('n'),
      defaults: {
        parentId: null as string | null,
        link: null as string | null,
      },
    });
    child({ parent: N, children: N, key: 'parentId' });
    ref({ from: N, field: 'link', to: N });
    const scope = fork();
    await allSettled(N.create, {
      scope,
      params: [
        { id: 'root' },
        { id: 'kid', data: { parentId: 'root' } },
        { id: 'other', data: { link: 'root' } },
      ],
    });

    await allSettled(N.delete, { scope, params: 'root' });

    expect(scope.getState(N.$instances)).toEqual({
      other: { parentId: null, link: null },
    });
  });

  test('дерево + обычные дети узлов: дети удалённого корня остаются', async () => {
    const N = collection({
      name: uniq('n'),
      defaults: { parentId: null as string | null },
    });
    const F = collection({ name: uniq('f'), defaults: { nodeId: '' } });
    child({ parent: N, children: N, key: 'parentId' });
    child({ parent: N, children: F, key: 'nodeId' });
    const scope = fork();
    await allSettled(N.create, {
      scope,
      params: [{ id: 'root' }, { id: 'kid', data: { parentId: 'root' } }],
    });
    await allSettled(F.create, {
      scope,
      params: [
        { id: 'f-root', data: { nodeId: 'root' } },
        { id: 'f-kid', data: { nodeId: 'kid' } },
      ],
    });

    await allSettled(N.delete, { scope, params: 'root' });

    expect(scope.getState(N.$instances)).toEqual({});
    expect(scope.getState(F.$instances)).toEqual({});
  });

  test('union.delete со ссылками разных видов: ref чистит только последний вид', async () => {
    const A = collection({ name: uniq('a'), defaults: { n: 0 } });
    const K = collection({ name: uniq('k'), defaults: { n: 0 } });
    const people = union({ adult: A, kid: K });
    type Person = { kind: 'adult'; id: string } | { kind: 'kid'; id: string };
    const B = collection({
      name: uniq('b'),
      defaults: { list: [] as Person[] },
    });
    ref({ from: B, field: 'list', to: people });
    const refs: Person[] = [
      { kind: 'adult', id: 'a1' },
      { kind: 'kid', id: 'k1' },
    ];
    const scope = fork();
    await allSettled(people.create, { scope, params: refs });
    await allSettled(B.create, {
      scope,
      params: { id: 'b', data: { list: refs } },
    });

    await allSettled(people.delete, { scope, params: refs });

    expect(scope.getState(A.$instances)).toEqual({});
    expect(scope.getState(K.$instances)).toEqual({});
    expect(scope.getState(B.$instances).b!.list).toEqual([]);
  });

  test('два delete цели за тик, sample объявлены до ref: первая ссылка остаётся', async () => {
    const T = collection({ name: uniq('t'), defaults: { n: 0 } });
    const go = createEvent();
    sample({ clock: go, fn: () => 'a', target: T.delete });
    sample({ clock: go, fn: () => 'b', target: T.delete });
    const F = collection({
      name: uniq('f'),
      defaults: { list: [] as string[] },
    });
    ref({ from: F, field: 'list', to: T });
    const scope = fork();
    await allSettled(T.create, { scope, params: [{ id: 'a' }, { id: 'b' }] });
    await allSettled(F.create, {
      scope,
      params: { id: 'f', data: { list: ['a', 'b'] } },
    });

    await allSettled(go, { scope });

    expect(scope.getState(T.$instances)).toEqual({});
    expect(scope.getState(F.$instances).f!.list).toEqual([]);
  });

  test('два delete родителя за тик, sample объявлены до child: дети первого остаются', async () => {
    const P = collection({ name: uniq('p'), defaults: { n: 0 } });
    const go = createEvent();
    sample({ clock: go, fn: () => 'a', target: P.delete });
    sample({ clock: go, fn: () => 'b', target: P.delete });
    const C = collection({ name: uniq('c'), defaults: { pid: '' } });
    child({ parent: P, children: C, key: 'pid' });
    const scope = fork();
    await allSettled(P.create, { scope, params: [{ id: 'a' }, { id: 'b' }] });
    await allSettled(C.create, {
      scope,
      params: [
        { id: 'ca', data: { pid: 'a' } },
        { id: 'cb', data: { pid: 'b' } },
      ],
    });

    await allSettled(go, { scope });

    expect(scope.getState(P.$instances)).toEqual({});
    expect(scope.getState(C.$instances)).toEqual({});
  });
});

// 2. Та же причина в самой модели: каждая команда — sample с source и batch. Команды, запущенные
// без промежуточного sample (prepend, массив target), склеиваются и переставляются:
// выполняются в порядке объявления sample внутри model(), а не в порядке вызова.
describe('команды модели, запущенные подряд в одном тике', () => {
  test('одно событие экземпляра дважды: первый вызов теряется', async () => {
    const M = collection({
      name: uniq('m'),
      defaults: { n: 0 },
      events: { inc: s => ({ ...s, n: s.n + 1 }) },
    });
    const go = createEvent();
    const incA = M.events.inc.prepend(() => ({ id: 'a' }));
    const incB = M.events.inc.prepend(() => ({ id: 'b' }));
    sample({ clock: go, target: [incA, incB] });
    const scope = fork();
    await allSettled(M.create, { scope, params: [{ id: 'a' }, { id: 'b' }] });

    await allSettled(go, { scope });

    expect(scope.getState(M.$instances)).toEqual({ a: { n: 1 }, b: { n: 1 } });
  });

  test('rename, затем update по новому id: update выполняется раньше rename', async () => {
    const M = collection({ name: uniq('m'), defaults: { n: 0 } });
    const go = createEvent();
    const moved = M.rename.prepend(() => ({ from: 'draft', to: 'server' }));
    const filled = M.update.prepend(() => ({ id: 'server', data: { n: 5 } }));
    sample({ clock: go, target: [moved, filled] });
    const scope = fork();
    await allSettled(M.create, { scope, params: { id: 'draft' } });

    await allSettled(go, { scope });

    expect(scope.getState(M.$instances)).toEqual({ server: { n: 5 } });
  });

  test('delete, затем create того же id: экземпляра в итоге нет', async () => {
    const M = collection({ name: uniq('m'), defaults: { n: 0 } });
    const go = createEvent();
    const dropped = M.delete.prepend(() => 'a');
    const made = M.create.prepend(() => ({ id: 'a', data: { n: 9 } }));
    sample({ clock: go, target: [dropped, made] });
    const scope = fork();
    await allSettled(M.create, { scope, params: { id: 'a' } });

    await allSettled(go, { scope });

    expect(scope.getState(M.$instances)).toEqual({ a: { n: 9 } });
  });
});

// 3. README: `$idsByParent` — «in creation order». Порядок берётся из порядка ключей объекта.
describe('порядок id', () => {
  test('числовые id сортируются, а не идут в порядке создания', async () => {
    const P = collection({ name: uniq('p'), defaults: { t: '' } });
    const C = collection({ name: uniq('c'), defaults: { pid: '' } });
    const rel = child({ parent: P, children: C, key: 'pid' });
    const scope = fork();
    await allSettled(P.create, { scope, params: { id: 'p' } });
    await allSettled(C.create, {
      scope,
      params: { id: '10', data: { pid: 'p' } },
    });
    await allSettled(C.create, {
      scope,
      params: { id: '2', data: { pid: 'p' } },
    });

    expect(scope.getState(rel.$idsByParent)).toEqual({ p: ['10', '2'] });
  });

  test('rename переносит экземпляр в конец списка', async () => {
    const P = collection({ name: uniq('p'), defaults: { t: '' } });
    const C = collection({ name: uniq('c'), defaults: { pid: '' } });
    const rel = child({ parent: P, children: C, key: 'pid' });
    const scope = fork();
    await allSettled(P.create, { scope, params: { id: 'p' } });
    await allSettled(C.create, {
      scope,
      params: [
        { id: 'draft', data: { pid: 'p' } },
        { id: 'second', data: { pid: 'p' } },
      ],
    });

    await allSettled(C.rename, {
      scope,
      params: { from: 'draft', to: 'server' },
    });

    expect(scope.getState(rel.$idsByParent)).toEqual({
      p: ['server', 'second'],
    });
  });
});

// 4. `instances[id]` без проверки собственного ключа находит свойства Object.prototype.
describe('id, совпадающий со свойством Object.prototype', () => {
  test('update несуществующего "constructor" создаёт экземпляр вместо missed', async () => {
    const M = collection({ name: uniq('m'), defaults: { n: 0 } });
    const scope = fork();
    const missed: unknown[] = [];
    createWatch({ unit: M.missed, scope, fn: item => missed.push(item) });

    await allSettled(M.update, {
      scope,
      params: { id: 'constructor', data: { n: 1 } },
    });

    expect(scope.getState(M.$ids)).toEqual([]);
    expect(missed).toEqual([{ action: 'update', ids: ['constructor'] }]);
  });

  test('upsert нового "toString" не применяет defaults', async () => {
    const M = collection({ name: uniq('m'), defaults: { n: 0 } });
    const scope = fork();

    await allSettled(M.upsert, { scope, params: { id: 'toString' } });

    expect(scope.getState(M.$instances).toString).toEqual({ n: 0 });
  });
});

// 5. Сторы помечаются изменёнными без изменений.
describe('лишние обновления сторов', () => {
  test('clear пустой модели обновляет $instances', async () => {
    const M = collection({ name: uniq('m'), defaults: { n: 0 } });
    const scope = fork();
    let updates = 0;
    createWatch({ unit: M.$instances.updates, scope, fn: () => updates++ });

    await allSettled(M.clear, { scope });

    expect(updates).toBe(0);
  });

  test('запись в поле экземпляра обновляет $ids', async () => {
    const M = collection({ name: uniq('m'), defaults: { n: 0 } });
    const scope = fork();
    await allSettled(M.create, { scope, params: { id: 'a' } });
    let updates = 0;
    createWatch({ unit: M.$ids.updates, scope, fn: () => updates++ });

    await allSettled(M.update, { scope, params: { id: 'a', data: { n: 1 } } });

    expect(updates).toBe(0);
  });
});

// 6. Типы: ref принимает поле `string` (без null), а при удалении цели пишет в него null.
describe('типы ref', () => {
  test('одиночная ссылка обязана допускать null', () => {
    const T = collection({ name: uniq('t'), defaults: { t: '' } });
    const F = collection({
      name: uniq('f'),
      defaults: { owner: '', maybe: null as string | null, many: [''] },
    });

    // @ts-expect-error в поле `string` нельзя записать null при удалении цели
    ref({ from: F, field: 'owner', to: T });
    ref({ from: F, field: 'maybe', to: T });
    ref({ from: F, field: 'many', to: T });

    expect(true).toBe(true);
  });
});

// 7. Вид связи меняется между рендерами: updateFilter сравнивает новое значение со старым,
// считая оба массивами детей.
describe('react: смена вида запроса детей', () => {
  const seed = async () => {
    const P = collection({ name: uniq('p'), defaults: { t: '' } });
    const C = collection({ name: uniq('c'), defaults: { pid: '' } });
    const rel = child({ parent: P, children: C, key: 'pid' });
    const scope = fork();
    await allSettled(P.create, { scope, params: { id: 'p' } });
    await allSettled(C.create, {
      scope,
      params: { id: 'c', data: { pid: 'p' } },
    });

    return { P, rel, scope };
  };
  const toNull = () => null;

  test('useChildren: селектор вернул null, затем селектор убрали — TypeError', async () => {
    const { rel, scope } = await seed();
    const { result, rerender } = renderHook(
      ({ selector }: { selector: (() => null) | undefined }) =>
        selector ? useChildren(rel, 'p', selector) : useChildren(rel, 'p'),
      {
        wrapper: wrapperFor(scope),
        initialProps: { selector: toNull as (() => null) | undefined },
      },
    );

    expect(result.current).toBe(null);
    rerender({ selector: undefined });

    expect(result.current).toEqual([{ pid: 'p' }]);
  });

  test('useCollection: childrenOf(rel, selector) → childrenOf(rel) — TypeError', async () => {
    const { P, rel, scope } = await seed();
    const selected = childrenOf(rel, toNull);
    const plain = childrenOf(rel);
    const { result, rerender } = renderHook(
      ({ full }: { full: boolean }) =>
        useCollection(P, 'p', { kids: full ? plain : selected })
          .kids as unknown,
      { wrapper: wrapperFor(scope), initialProps: { full: false } },
    );

    expect(result.current).toBe(null);
    rerender({ full: true });

    expect(result.current).toEqual([{ pid: 'p' }]);
  });
});

describe('после перехода на редьюсеры', () => {
  test('clear сообщает об удалённых в deleted, и связи на него реагируют', async () => {
    const T = collection({ name: uniq('t'), defaults: { t: '' } });
    const C = collection({ name: uniq('c'), defaults: { tid: '' } });
    const F = collection({
      name: uniq('f'),
      defaults: { owner: null as string | null },
    });
    child({ parent: T, children: C, key: 'tid' });
    ref({ from: F, field: 'owner', to: T });
    const scope = fork();
    const facts: string[][] = [];
    createWatch({ unit: T.deleted, scope, fn: ids => facts.push(ids) });
    await allSettled(T.create, { scope, params: [{ id: 'a' }, { id: 'b' }] });
    await allSettled(T.alias, { scope, params: { alias: 'x', id: 'a' } });
    await allSettled(C.create, {
      scope,
      params: { id: 'c1', data: { tid: 'x' } },
    });
    await allSettled(F.create, {
      scope,
      params: { id: 'f1', data: { owner: 'b' } },
    });

    await allSettled(T.clear, { scope });
    await allSettled(T.clear, { scope });

    expect(facts).toEqual([['a', 'b', 'x']]);
    expect(scope.getState(C.$instances)).toEqual({});
    expect(scope.getState(F.$instances).f1).toEqual({ owner: null });
  });

  test('create существующего id сохраняет его место, upsert и create добавляют в конец', async () => {
    const M = collection({ name: uniq('m'), defaults: { n: 0 } });
    const scope = fork();
    await allSettled(M.create, {
      scope,
      params: [{ id: '10' }, { id: '2' }, { id: 'a' }],
    });
    await allSettled(M.create, { scope, params: { id: '2', data: { n: 1 } } });
    await allSettled(M.upsert, { scope, params: [{ id: '1' }, { id: 'a' }] });
    await allSettled(M.delete, { scope, params: '10' });

    expect(scope.getState(M.$ids)).toEqual(['2', 'a', '1']);
  });

  test('необязательный payload редьюсера можно не передавать', async () => {
    const M = collection({
      name: uniq('m'),
      defaults: { n: 0 },
      events: {
        bumped: (item, by?: number) => ({ ...item, n: item.n + (by ?? 1) }),
      },
    });
    const scope = fork();
    await allSettled(M.create, { scope, params: { id: 'a' } });
    await allSettled(M.events.bumped, { scope, params: { id: 'a' } });
    await allSettled(M.events.bumped, {
      scope,
      params: { id: 'a', payload: 5 },
    });

    const { result } = renderHook(() => useCollection(M, 'a'), {
      wrapper: wrapperFor(scope),
    });

    act(() => {
      result.current.events.bumped();
      result.current.events.bumped(10);
    });

    expect(scope.getState(M.$instances).a).toEqual({ n: 17 });
  });
});
