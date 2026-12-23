import { allSettled, fork } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $booking,
  $total,
  Adults,
  appStarted,
  Children,
  documentsCleared,
  passengerAdded,
  passengersAdded,
  Bookings,
  passengerRemoved,
} from './index';

async function seed() {
  const scope = fork();

  await allSettled(appStarted, {
    scope,
    params: { passengers: ['adult', 'child'] },
  });

  return scope;
}

describe('tickets booking model', () => {
  test('creates passengers of both kinds and references them from the booking', async () => {
    const scope = await seed();

    expect(scope.getState($booking)?.passengers).toEqual([
      { kind: 'adult', id: 'adult-1' },
      { kind: 'child', id: 'child-1' },
    ]);
    expect(scope.getState($total)).toBe(180);
  });

  test('clears documents of the passengers in the booking only', async () => {
    const scope = await seed();

    await allSettled(Adults.instances.create, {
      scope,
      params: { id: 'stranger', payload: { passport: '42' } },
    });
    await allSettled(Adults.passportChanged, {
      scope,
      params: { id: 'adult-1', payload: '12ab34' },
    });
    await allSettled(Children.birthCertificateChanged, {
      scope,
      params: { id: 'child-1', payload: 'II-AB' },
    });

    expect(scope.getState(Adults.instances.$state)['adult-1']?.passport).toBe(
      '1234',
    );

    await allSettled(documentsCleared, { scope });

    expect(scope.getState(Adults.instances.$state)).toMatchObject({
      'adult-1': { passport: '' },
      stranger: { passport: '42' },
    });
    expect(scope.getState(Children.instances.$state)['child-1']).toMatchObject({
      birthCertificate: '',
    });
  });

  test('removing a passenger deletes the instance and its reference', async () => {
    const scope = await seed();

    await allSettled(passengerRemoved, {
      scope,
      params: { kind: 'adult', id: 'adult-1' },
    });

    expect(scope.getState(Adults.instances.$state)).toEqual({});
    expect(scope.getState($booking)?.passengers).toEqual([
      { kind: 'child', id: 'child-1' },
    ]);
    expect(scope.getState($total)).toBe(60);
  });

  test('пустое поле возраста не превращает ребёнка в младенца', async () => {
    const scope = await seed();

    await allSettled(Children.ageChanged, {
      scope,
      params: { id: 'child-1', payload: 7 },
    });
    await allSettled(Children.ageChanged, {
      scope,
      params: { id: 'child-1', payload: Number.NaN },
    });

    expect(scope.getState(Children.instances.$state)['child-1']?.age).toBe(7);
    expect(scope.getState($total)).toBe(180);
  });
});

test('a passenger created outside the booking does not join it', async () => {
  const scope = await seed();

  await allSettled(Adults.instances.addFx, {
    scope,
    params: { payload: { name: 'Stranger' } },
  });
  await allSettled(passengerAdded, { scope, params: 'adult' });

  expect(scope.getState($booking)!.passengers).toEqual([
    { kind: 'adult', id: 'adult-1' },
    { kind: 'child', id: 'child-1' },
    { kind: 'adult', id: 'adult-3' },
  ]);
});

test('a passenger id is not given twice, also after a removal', async () => {
  const scope = await seed();

  await allSettled(passengerRemoved, {
    scope,
    params: { kind: 'child', id: 'child-1' },
  });
  await allSettled(passengerAdded, { scope, params: 'child' });
  await allSettled(passengerAdded, { scope, params: 'adult' });

  const ids = scope.getState($booking)!.passengers.map(({ id }) => id);

  // Every kind counts on its own; a removed id is not given again.
  expect(ids).toEqual(['adult-1', 'child-2', 'adult-2']);
  expect(new Set(ids).size).toBe(ids.length);
});

test('overlapping requests keep their own generated ids and input order', async () => {
  const scope = fork();
  await allSettled(appStarted, { scope, params: { passengers: [] } });
  const [, outside] = await Promise.all([
    allSettled(passengersAdded, { scope, params: ['child', 'adult', 'child'] }),
    allSettled(Adults.instances.addFx, {
      scope,
      params: { payload: { name: 'outside' } },
    }),
    allSettled(passengersAdded, { scope, params: ['adult', 'child', 'adult'] }),
  ]);
  expect(outside).toEqual({ status: 'done', value: ['adult-2'] });
  expect(scope.getState($booking)?.passengers).toEqual([
    { kind: 'child', id: 'child-1' },
    { kind: 'adult', id: 'adult-1' },
    { kind: 'child', id: 'child-2' },
    { kind: 'adult', id: 'adult-3' },
    { kind: 'child', id: 'child-3' },
    { kind: 'adult', id: 'adult-4' },
  ]);
  expect(scope.getState($total)).toBe(540);
});

test('same id in two models counts separately, deleting the booking keeps passengers alive', async () => {
  const scope = await seed();
  await allSettled(Children.instances.rename, {
    scope,
    params: { from: 'child-1', to: 'adult-1' },
  });
  expect(scope.getState($total)).toBe(180);
  await allSettled(passengerRemoved, {
    scope,
    params: { kind: 'adult', id: 'adult-1' },
  });
  expect(scope.getState($booking)?.passengers).toEqual([
    { kind: 'child', id: 'adult-1' },
  ]);
  expect(scope.getState($total)).toBe(60);
  await allSettled(Bookings.instances.clear, { scope });
  expect(scope.getState($booking)).toBeNull();
  expect(scope.getState(Children.instances.$ids)).toEqual(['adult-1']);
});
