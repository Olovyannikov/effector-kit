/** @vitest-environment jsdom */

import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, expectTypeOf, test } from 'vitest';

import { collection, collectionState, ref, type StateOf, union } from '../lib';
import { useReferrerIds } from '../lib/react';

afterEach(cleanup);

let counter = 0;
const uniq = (name: string) => `ri-${name}-${counter++}`;

function boards() {
  const Counters = collection({ name: uniq('counters'), defaults: { n: 0 } });
  const Boards = collection({
    name: uniq('boards'),
    defaults: { selected: [] as string[], pinned: null as string | null },
  });
  const selected = ref({ from: Boards, field: 'selected', to: Counters });
  const pinned = ref({ from: Boards, field: 'pinned', to: Counters });
  const scope = fork({
    values: [
      [
        Counters.$state,
        collectionState(
          { a: { n: 1 }, b: { n: 2 }, c: { n: 3 } },
          { alias: 'a' },
        ),
      ],
      [
        Boards.$state,
        collectionState({
          x: { selected: ['a', 'b', 'a'], pinned: 'b' },
          y: { selected: ['alias'], pinned: null },
          z: { selected: [], pinned: 'b' },
        }),
      ],
    ],
  });

  return { Counters, Boards, selected, pinned, scope };
}

describe('ref.$idsByTarget', () => {
  test('список ссылок: кто ссылается на цель, в порядке модели; алиас — под настоящим id', () => {
    const { selected, scope } = boards();

    expect(scope.getState(selected.$idsByTarget)).toEqual({
      a: ['x', 'y'],
      b: ['x'],
    });
  });

  test('одиночная ссылка', () => {
    const { pinned, scope } = boards();

    expect(scope.getState(pinned.$idsByTarget)).toEqual({ b: ['x', 'z'] });
  });

  test('следит за записью, удалением цели и её переносом', async () => {
    const { Counters, Boards, selected, scope } = boards();

    await allSettled(Boards.update, {
      scope,
      params: { id: 'z', data: { selected: ['c'] } },
    });
    expect(scope.getState(selected.$idsByTarget).c).toEqual(['z']);

    await allSettled(Counters.delete, { scope, params: 'a' });
    expect(scope.getState(selected.$idsByTarget)).toEqual({
      b: ['x'],
      c: ['z'],
    });

    await allSettled(Counters.rename, {
      scope,
      params: { from: 'b', to: 'b2' },
    });
    expect(scope.getState(selected.$idsByTarget)).toEqual({
      b2: ['x'],
      c: ['z'],
    });
  });

  test('стор один и тот же при повторном обращении', () => {
    const { selected } = boards();

    expect(selected.$idsByTarget).toBe(selected.$idsByTarget);
  });

  test('объединение: индекс по ключу модели и по id', async () => {
    const Adults = collection({ name: uniq('adults'), defaults: { name: '' } });
    const Kids = collection({ name: uniq('kids'), defaults: { age: 0 } });
    const passengers = union({ adult: Adults, kid: Kids });
    type Passenger =
      | { kind: 'adult'; id: string }
      | { kind: 'kid'; id: string };
    const Bookings = collection({
      name: uniq('bookings'),
      defaults: { passengers: [] as Passenger[] },
    });
    const booked = ref({ from: Bookings, field: 'passengers', to: passengers });
    const scope = fork({
      values: [
        [Adults.$state, collectionState({ p1: { name: 'Ann' } })],
        [Kids.$state, collectionState({ p1: { age: 5 } })],
        [
          Bookings.$state,
          collectionState({
            b1: {
              passengers: [
                { kind: 'adult', id: 'p1' },
                { kind: 'kid', id: 'p1' },
              ] as Passenger[],
            },
            b2: { passengers: [{ kind: 'kid', id: 'p1' }] as Passenger[] },
          }),
        ],
      ],
    });

    expect(scope.getState(booked.$idsByTarget)).toEqual({
      adult: { p1: ['b1'] },
      kid: { p1: ['b1', 'b2'] },
    });

    function Who() {
      const ids = useReferrerIds(booked, { kind: 'kid', id: 'p1' });

      return <output>{ids.join(',')}</output>;
    }
    render(
      <Provider value={scope}>
        <Who />
      </Provider>,
    );
    expect(screen.getByRole('status').textContent).toBe('b1,b2');

    await act(() => allSettled(Bookings.delete, { scope, params: 'b1' }));
    expect(screen.getByRole('status').textContent).toBe('b2');
  });
});

describe('useReferrerIds', () => {
  test('по id и по алиасу цели; перерисовывает только при смене набора', async () => {
    const { Boards, selected, scope } = boards();
    let renders = 0;

    function Who({ id }: { id: string | null }) {
      renders += 1;

      return <output>{useReferrerIds(selected, id).join(',') || '-'}</output>;
    }
    const view = render(
      <Provider value={scope}>
        <Who id="alias" />
      </Provider>,
    );
    expect(screen.getByRole('status').textContent).toBe('x,y');

    const before = renders;
    await act(() =>
      allSettled(Boards.update, {
        scope,
        params: { id: 'z', data: { pinned: null } },
      }),
    );
    expect(renders).toBe(before);

    await act(() =>
      allSettled(Boards.update, {
        scope,
        params: { id: 'z', data: { selected: ['a'] } },
      }),
    );
    expect(screen.getByRole('status').textContent).toBe('x,y,z');

    view.rerender(
      <Provider value={scope}>
        <Who id={null} />
      </Provider>,
    );
    expect(screen.getByRole('status').textContent).toBe('-');
  });
});

test('StateOf даёт тип экземпляра модели', () => {
  const Todos = collection({
    name: uniq('todos'),
    defaults: { title: '', done: false },
    events: { toggled: todo => ({ ...todo, done: !todo.done }) },
  });

  expectTypeOf<StateOf<typeof Todos>>().toEqualTypeOf<{
    title: string;
    done: boolean;
  }>();
});
