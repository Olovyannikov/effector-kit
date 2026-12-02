import { allSettled, createEvent, fork, sample } from 'effector';
import { expect, test } from 'vitest';
import {
  contract,
  define,
  model,
  ref,
  type TNumber,
  type TString,
} from '../lib';

test('a ref forgets an instance when it is deleted', async () => {
  const counterModel = model({
    contract: contract({
      count: define.store(define.schema<TNumber>(), 0),
    })(),
    fn: ({ count }) => ({ count }),
  });
  const dashboardModel = model({
    contract: contract({
      name: define.store(define.schema<TString>(), ''),
    })(),
    fn: ({ name }) => {
      const selected = ref(counterModel);
      const track = createEvent<string>();

      sample({ clock: track, target: selected.add });

      return { name, selected, track };
    },
  });
  const scope = fork();
  const tracked = (id: string) =>
    Object.values(
      (scope.getState(dashboardModel.$instances)[id] as any)['~refs'],
    )[0];

  await allSettled(counterModel.create, {
    scope,
    params: [
      { id: 'c1', data: { count: 1 } },
      { id: 'c2', data: { count: 2 } },
    ],
  });
  await allSettled(dashboardModel.create, {
    scope,
    params: [
      { id: 'd1', data: { name: 'first' } },
      { id: 'd2', data: { name: 'second' } },
    ],
  });
  await allSettled(dashboardModel.lens.track.target(), {
    scope,
    params: 'c1',
  });
  await allSettled(dashboardModel.lens.ids('d1').track.target(), {
    scope,
    params: 'c2',
  });

  await allSettled(counterModel.delete, { scope, params: 'c1' });

  expect(tracked('d1')).toEqual(['c2']);
  expect(tracked('d2')).toEqual([]);
});

test('"id" is reserved for the instance id', () => {
  expect(() =>
    model({
      contract: contract({
        id: define.store(define.schema<TString>(), ''),
      })(),
      fn: api => api,
    }),
  ).toThrow(/"id" is reserved/);
});
