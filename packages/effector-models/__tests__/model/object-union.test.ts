import { allSettled, createEvent, sample, fork } from 'effector';
import { expect, test } from 'vitest';
import { model, ref, union, type UnionRef } from '../../lib';

function setup() {
  const Adults = model({ name: '' });
  const Children = model({ age: 5 });
  const People = union({ adult: Adults, child: Children });
  type Person = UnionRef<typeof People.models>;
  const Orders = model({
    people: [] as Person[],
    contact: null as Person | null,
    previous: null as string | null,
  });
  const owners = ref({ from: Orders, field: 'people', to: People });
  ref({ from: Orders, field: 'contact', to: People });
  const previous = ref({ from: Orders, field: 'previous', to: Orders });
  const adult = { kind: 'adult', id: '1' } as const;
  const child = { kind: 'child', id: '1' } as const;
  const scope = fork({
    values: [
      Adults.instances.seed({ '1': { name: 'Ada' } }),
      Children.instances.seed({ '1': { age: 5 } }),
      Orders.instances.seed({
        a: { people: [adult, child, child], contact: adult, previous: null },
        b: { people: [child], contact: child, previous: 'a' },
      }),
    ],
  });
  return {
    Adults,
    Children,
    People,
    Orders,
    owners,
    previous,
    adult,
    child,
    scope,
  };
}

test('union references follow renames and deletion by kind, including repeated links', async () => {
  const { Adults, People, Orders, owners, child, adult, scope } = setup();
  expect(scope.getState(owners.$idsByTarget)).toEqual({
    adult: { 1: ['a'] },
    child: { 1: ['a', 'b'] },
  });
  expect(scope.getState(People.instances.$state)).toEqual({
    adult: { 1: { name: 'Ada' } },
    child: { 1: { age: 5 } },
  });
  const unchanged = scope.getState(owners.$idsByTarget).child['1'];
  await allSettled(Adults.instances.rename, {
    scope,
    params: { from: '1', to: '2' },
  });
  expect(scope.getState(owners.$idsByTarget).child['1']).toBe(unchanged);
  const moved = { ...adult, id: '2' };
  expect(scope.getState(Orders.instances.$state).a).toMatchObject({
    people: [moved, child, child],
    contact: moved,
  });
  await allSettled(People.instances.delete, { scope, params: child });
  expect(scope.getState(Orders.instances.$state)).toMatchObject({
    a: { people: [moved], contact: moved },
    b: { people: [], contact: null },
  });
  expect(scope.getState(owners.$idsByTarget)).toEqual({
    adult: { 2: ['a'] },
    child: {},
  });
});

test('references do not own their targets and support same-model links', async () => {
  const { Orders, Adults, Children, People, previous, scope, adult, child } =
    setup();
  expect(scope.getState(previous.$idsByTarget)).toEqual({ a: ['b'] });
  await allSettled(Orders.instances.delete, { scope, params: 'a' });
  expect(scope.getState(Orders.instances.$state).b?.previous).toBeNull();
  expect(scope.getState(Adults.instances.$ids)).toEqual(['1']);
  expect(scope.getState(Children.instances.$ids)).toEqual(['1']);
  await allSettled(People.instances.delete, { scope, params: [adult, child] });
  expect(scope.getState(People.instances.$state)).toEqual({
    adult: {},
    child: {},
  });
});

test('only union members reserve kind for the view discriminant', () => {
  const tagged = model({ kind: '' });
  const command = model({ value: 0 }, { kind: row => row });
  // @ts-expect-error union members cannot shadow kind with a field
  expect(() => union({ tagged })).toThrow(/kind/);
  // @ts-expect-error union members cannot shadow kind with a command
  expect(() => union({ command })).toThrow(/kind/);
});

test('deleting through a union and recreating through its model keeps the replacement', async () => {
  const { scope, People, Adults, adult } = setup();
  const replace = createEvent();
  sample({ clock: replace, fn: () => adult, target: People.instances.delete });
  sample({
    clock: replace,
    fn: () => ({ id: adult.id, payload: { name: 'Grace' } }),
    target: Adults.instances.create,
  });
  await allSettled(replace, { scope });
  expect(scope.getState(Adults.instances.$state)['1']).toEqual({
    name: 'Grace',
  });
});
