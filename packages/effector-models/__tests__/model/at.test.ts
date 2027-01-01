import {
  allSettled,
  createEffect,
  createEvent,
  createStore,
  type EventCallable,
  fork,
  sample,
} from 'effector';
import { describe, expect, expectTypeOf, test } from 'vitest';

import { collection } from '../compat';
import { model } from '../../lib/legacy';

let counter = 0;
const uniq = (name: string) => `at-${name}-${counter++}`;

const makeTodos = () =>
  collection({
    name: uniq('todos'),
    defaults: { title: '', done: false },
    events: {
      renamed: (todo, title: string) => ({ ...todo, title }),
      toggled: todo => ({ ...todo, done: !todo.done }),
    },
  });

describe('at of a collection', () => {
  test('$state follows the id in the store; null and a missing id give null', async () => {
    const Todos = makeTodos();
    const $selected = createStore<string | null>(null);
    const selected = Todos.at($selected);
    const scope = fork({
      values: [Todos.seed({ a: { title: 'A', done: false } })],
    });

    expect(scope.getState(selected.$state)).toBeNull();

    await allSettled($selected, { scope, params: 'a' });
    expect(scope.getState(selected.$state)).toEqual({
      title: 'A',
      done: false,
    });

    await allSettled($selected, { scope, params: 'gone' });
    expect(scope.getState(selected.$state)).toBeNull();
  });

  test('an alias works in place of the id', async () => {
    const Todos = makeTodos();
    const first = Todos.at('first');
    const scope = fork({
      values: [Todos.seed({ a: { title: 'A', done: false } }, { first: 'a' })],
    });

    expect(scope.getState(first.$state)?.title).toBe('A');

    await allSettled(first.events.renamed, { scope, params: 'A2' });
    expect(scope.getState(Todos.$instances).a?.title).toBe('A2');
  });

  test('events go to the instance whose id is in the store at the call; every call arrives', async () => {
    const Todos = makeTodos();
    const $selected = createStore<string | null>('a');
    const selected = Todos.at($selected);
    const twice = createEvent();

    sample({ clock: twice, target: [selected.events.toggled] });
    sample({ clock: twice, target: [selected.events.toggled] });

    const scope = fork({
      values: [
        Todos.seed({
          a: { title: 'A', done: false },
          b: { title: 'B', done: false },
        }),
      ],
    });

    await allSettled(selected.events.renamed, { scope, params: 'A2' });
    await allSettled($selected, { scope, params: 'b' });
    await allSettled(selected.events.renamed, { scope, params: 'B2' });

    expect(scope.getState(Todos.$instances)).toMatchObject({
      a: { title: 'A2' },
      b: { title: 'B2' },
    });

    // Two calls in one tick: two toggles, back to where it was.
    await allSettled(twice, { scope });
    expect(scope.getState(Todos.$instances).b?.done).toBe(false);
  });

  test('a missing id goes to missed; null drops the call', async () => {
    const Todos = makeTodos();
    const $selected = createStore<string | null>('gone');
    const selected = Todos.at($selected);
    const missed: string[][] = [];
    const scope = fork();

    Todos.missed.watch(({ ids }) => missed.push(ids));
    await allSettled(selected.events.renamed, { scope, params: 'x' });
    await allSettled($selected, { scope, params: null });
    await allSettled(selected.events.renamed, { scope, params: 'y' });

    expect(missed).toEqual([['gone']]);
  });

  test('the types: the payload of an event, the state or null', () => {
    const Todos = makeTodos();
    const one = Todos.at('a');

    expectTypeOf(one.$state.getState()).toEqualTypeOf<{
      title: string;
      done: boolean;
    } | null>();
    expectTypeOf(one.events.renamed).toEqualTypeOf<EventCallable<string>>();
    expectTypeOf(one.events.toggled).toEqualTypeOf<EventCallable<void>>();
  });
});

describe('at of a model', () => {
  const makeOrders = () =>
    model(
      () => {
        const added = createEvent<string>();
        const saveFx = createEffect<number, void>(() => {});
        const $lines = createStore<string[]>([]).on(added, (lines, line) => [
          ...lines,
          line,
        ]);
        const $saves = createStore(0).on(saveFx.done, saves => saves + 1);

        return { lines: $lines, saves: $saves, added, saveFx };
      },
      { serialize: 'ignore' },
    ).keyed(uniq('orders'));

  test('the state of one instance, its events and effects without an id', async () => {
    const Orders = makeOrders();
    const $restaurant = createStore<string | null>('pizza');
    const current = Orders.at($restaurant);
    const scope = fork();

    await allSettled(Orders.create, { scope, params: ['pizza', 'sushi'] });
    await allSettled(current.events.added, { scope, params: 'Margherita' });
    await allSettled(current.events.saveFx, { scope, params: 1 });

    expect(scope.getState(current.$state)).toEqual({
      lines: ['Margherita'],
      saves: 1,
    });

    await allSettled($restaurant, { scope, params: 'sushi' });
    expect(scope.getState(current.$state)).toEqual({ lines: [], saves: 0 });

    await allSettled($restaurant, { scope, params: null });
    await allSettled(current.events.added, { scope, params: 'lost' });
    expect(scope.getState(Orders.$instances)).toEqual({
      pizza: { lines: ['Margherita'], saves: 1 },
      sushi: { lines: [], saves: 0 },
    });
  });

  test('the id store is read per scope', async () => {
    const Orders = makeOrders();
    const $restaurant = createStore<string | null>(null);
    const current = Orders.at($restaurant);
    const first = fork();
    const second = fork();

    for (const scope of [first, second]) {
      await allSettled(Orders.create, { scope, params: ['a', 'b'] });
    }

    await allSettled($restaurant, { scope: first, params: 'a' });
    await allSettled($restaurant, { scope: second, params: 'b' });
    await allSettled(current.events.added, { scope: first, params: 'one' });
    await allSettled(current.events.added, { scope: second, params: 'two' });

    expect(first.getState(Orders.$instances)).toMatchObject({
      a: { lines: ['one'] },
      b: { lines: [] },
    });
    expect(second.getState(Orders.$instances)).toMatchObject({
      a: { lines: [] },
      b: { lines: ['two'] },
    });
  });
});
