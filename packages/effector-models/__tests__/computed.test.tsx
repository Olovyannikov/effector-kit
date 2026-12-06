/** @vitest-environment jsdom */

import { act, cleanup, render, screen } from '@testing-library/react';
import { allSettled, createEvent, createStore, fork } from 'effector';
import { Provider } from 'effector-react';
import { afterEach, describe, expect, expectTypeOf, test } from 'vitest';

import { child, collection, collectionState, computed } from '../lib';
import { useComputed, useCollection } from '../lib/react';

afterEach(cleanup);

let counter = 0;
const uniq = (name: string) => `computed-${name}-${counter++}`;

function shop() {
  const Dishes = collection({ name: uniq('dishes'), defaults: { price: 0 } });
  const Lines = collection({
    name: uniq('lines'),
    defaults: { dish: '', amount: 1 },
    events: { increased: line => ({ ...line, amount: line.amount + 1 }) },
  });
  let calls = 0;
  const rows = computed(Lines, Dishes.$instances, (line, menu, id) => {
    calls += 1;

    return { id, total: (menu[line.dish]?.price ?? 0) * line.amount };
  });
  const scope = fork({
    values: [
      [
        Dishes.$state,
        collectionState({ tea: { price: 5 }, pie: { price: 20 } }),
      ],
      [
        Lines.$state,
        collectionState(
          { l1: { dish: 'tea', amount: 2 }, l2: { dish: 'pie', amount: 1 } },
          { first: 'l1' },
        ),
      ],
    ],
  });

  return { Dishes, Lines, rows, scope, calls: () => calls };
}

describe('computed', () => {
  test('значение на каждый экземпляр; видит другую модель через источник', () => {
    const { rows, scope } = shop();

    expect(scope.getState(rows.$instances)).toEqual({
      l1: { id: 'l1', total: 10 },
      l2: { id: 'l2', total: 20 },
    });
    expect(scope.getState(rows.$ids)).toEqual(['l1', 'l2']);
  });

  test('пересчитывается только изменившийся экземпляр; остальные сохраняют ссылку', async () => {
    const { Lines, rows, scope, calls } = shop();
    const before = scope.getState(rows.$instances);
    const callsBefore = calls();

    await allSettled(Lines.events.increased, { scope, params: { id: 'l1' } });

    const after = scope.getState(rows.$instances);
    expect(after.l1).toEqual({ id: 'l1', total: 15 });
    expect(after.l2).toBe(before.l2);
    expect(calls() - callsBefore).toBe(1);
  });

  test('смена источника пересчитывает всё, но тот же результат сохраняет ссылку', async () => {
    const { Dishes, rows, scope } = shop();
    const before = scope.getState(rows.$instances);

    await allSettled(Dishes.update, {
      scope,
      params: { id: 'pie', data: { price: 30 } },
    });

    const after = scope.getState(rows.$instances);
    expect(after.l2).toEqual({ id: 'l2', total: 30 });
    expect(after.l1).toBe(before.l1);
  });

  test('следит за набором экземпляров', async () => {
    const { Lines, rows, scope } = shop();

    await allSettled(Lines.create, {
      scope,
      params: { id: 'l3', data: { dish: 'tea', amount: 3 } },
    });
    await allSettled(Lines.delete, { scope, params: 'l1' });

    expect(scope.getState(rows.$instances)).toEqual({
      l2: { id: 'l2', total: 20 },
      l3: { id: 'l3', total: 15 },
    });
  });

  test('без источника; результат — не обязательно объект', async () => {
    const Todos = collection({
      name: uniq('todos'),
      defaults: { title: '' },
    });
    const lengths = computed(Todos, todo => todo.title.length);
    const scope = fork({
      values: [[Todos.$state, collectionState({ a: { title: 'abc' } })]],
    });

    expect(scope.getState(lengths.$instances)).toEqual({ a: 3 });
    expectTypeOf(scope.getState(lengths.$instances)).toEqualTypeOf<
      Record<string, number>
    >();
  });

  test('вычисление над вычислением: итог по детям', async () => {
    const { Lines, rows, scope } = shop();
    const Orders = collection({
      name: uniq('orders'),
      defaults: { title: '' },
    });
    const LinesOf = collection({
      name: uniq('order-lines'),
      defaults: { order: '', line: '' },
    });
    const linesOf = child({ parent: Orders, children: LinesOf, key: 'order' });
    const totals = computed(
      Orders,
      {
        ids: linesOf.$idsByParent,
        links: LinesOf.$instances,
        rows: rows.$instances,
      },
      (_, { ids, links, rows: all }, id) =>
        (ids[id] ?? []).reduce(
          (sum, link) => sum + (all[links[link]!.line]?.total ?? 0),
          0,
        ),
    );
    await allSettled(Orders.create, { scope, params: { id: 'o1' } });
    await allSettled(LinesOf.create, {
      scope,
      params: [
        { id: 'x', data: { order: 'o1', line: 'l1' } },
        { id: 'y', data: { order: 'o1', line: 'l2' } },
      ],
    });

    expect(scope.getState(totals.$instances)).toEqual({ o1: 30 });

    await allSettled(Lines.events.increased, { scope, params: { id: 'l2' } });
    expect(scope.getState(totals.$instances)).toEqual({ o1: 50 });
  });
});

describe('computed: значения по ветке дерева через get', () => {
  function tree() {
    const Nodes = collection({
      name: uniq('nodes'),
      defaults: { parentId: null as string | null, done: false },
      events: { toggled: node => ({ ...node, done: !node.done }) },
    });
    const nodes = child({ parent: Nodes, children: Nodes, key: 'parentId' });
    const $onlyDone = createStore(false, { name: uniq('only-done') });
    const flipped = createEvent();
    $onlyDone.on(flipped, value => !value);
    interface Stats {
      total: number;
      done: number;
    }
    const stats = computed(
      Nodes,
      { byParent: nodes.$idsByParent, onlyDone: $onlyDone },
      (node, { byParent, onlyDone }, id, get): Stats => {
        const own: Stats = {
          total: onlyDone && !node.done ? 0 : 1,
          done: node.done ? 1 : 0,
        };

        for (const childId of byParent[id] ?? []) {
          const inner = get(childId)!;

          own.total += inner.total;
          own.done += inner.done;
        }

        return own;
      },
    );
    // root ─ a ─ a1
    //      └ b
    const scope = fork({
      values: [
        [
          Nodes.$state,
          collectionState({
            root: { parentId: null, done: false },
            a: { parentId: 'root', done: false },
            a1: { parentId: 'a', done: true },
            b: { parentId: 'root', done: false },
          }),
        ],
      ],
    });

    return { Nodes, stats, scope, flipped };
  }

  test('значение узла складывается из значений его ветки', () => {
    const { stats, scope } = tree();

    expect(scope.getState(stats.$instances)).toEqual({
      root: { total: 4, done: 1 },
      a: { total: 2, done: 1 },
      a1: { total: 1, done: 1 },
      b: { total: 1, done: 0 },
    });
  });

  test('изменение листа доходит до корня; соседняя ветка сохраняет ссылку', async () => {
    const { Nodes, stats, scope } = tree();
    const before = scope.getState(stats.$instances);

    await allSettled(Nodes.events.toggled, { scope, params: { id: 'a1' } });

    const after = scope.getState(stats.$instances);
    expect(after.root).toEqual({ total: 4, done: 0 });
    expect(after.a).toEqual({ total: 2, done: 0 });
    expect(after.b).toBe(before.b);
  });

  test('источник пересчитывает всё дерево', async () => {
    const { stats, scope, flipped } = tree();

    await allSettled(flipped, { scope });

    expect(scope.getState(stats.$instances).root).toEqual({
      total: 1,
      done: 1,
    });
  });

  test('зависимость от самого себя — ошибка с понятным текстом', () => {
    const Loop = collection({ name: uniq('loop'), defaults: { next: '' } });
    const broken = computed(
      Loop,
      (item, _id, get): number => (get(item.next) ?? 0) + 1,
    );

    expect(() =>
      fork({
        values: [
          [
            Loop.$state,
            collectionState({ a: { next: 'b' }, b: { next: 'a' } }),
          ],
        ],
      }).getState(broken.$instances),
    ).toThrow(/depends on itself/);
  });
});

describe('React', () => {
  test('useCollection отдаёт вычисляемое значение своего экземпляра; чужие изменения не перерисовывают', async () => {
    const { Lines, rows, scope } = shop();
    let renders = 0;

    function Line({ id }: { id: string }) {
      renders += 1;
      const line = useCollection(Lines, id, { row: rows });

      return <output aria-label={id}>{line.row?.total}</output>;
    }
    function Total({ id }: { id: string }) {
      return <output aria-label="alias">{useComputed(rows, id)?.total}</output>;
    }
    render(
      <Provider value={scope}>
        <Line id="l2" />
        <Total id="first" />
      </Provider>,
    );

    expect(screen.getByLabelText('l2').textContent).toBe('20');
    expect(screen.getByLabelText('alias').textContent).toBe('10');
    const before = renders;

    await act(() =>
      allSettled(Lines.events.increased, { scope, params: { id: 'l1' } }),
    );
    expect(screen.getByLabelText('alias').textContent).toBe('15');
    expect(renders).toBe(before);

    await act(() =>
      allSettled(Lines.events.increased, { scope, params: { id: 'l2' } }),
    );
    expect(screen.getByLabelText('l2').textContent).toBe('40');
  });
});
