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
      { kind: 'child', id: 'child-2' },
    ]);
    expect(scope.getState($total)).toBe(180);
  });

  test('clears documents of the passengers in the booking only', async () => {
    const scope = await seed();

    await allSettled(Adults.create, {
      scope,
      params: { id: 'stranger', data: { passport: '42' } },
    });
    await allSettled(Adults.events.passportChanged, {
      scope,
      params: { id: 'adult-1', payload: '12ab34' },
    });
    await allSettled(Children.events.birthCertificateChanged, {
      scope,
      params: { id: 'child-2', payload: 'II-AB' },
    });

    expect(scope.getState(Adults.$instances)['adult-1']?.passport).toBe('1234');

    await allSettled(documentsCleared, { scope });

    expect(scope.getState(Adults.$instances)).toMatchObject({
      'adult-1': { passport: '' },
      stranger: { passport: '42' },
    });
    expect(scope.getState(Children.$instances)['child-2']).toMatchObject({
      birthCertificate: '',
    });
  });

  test('removing a passenger deletes the instance and its reference', async () => {
    const scope = await seed();

    await allSettled(passengerRemoved, {
      scope,
      params: { kind: 'adult', id: 'adult-1' },
    });

    expect(scope.getState(Adults.$instances)).toEqual({});
    expect(scope.getState($booking)?.passengers).toEqual([
      { kind: 'child', id: 'child-2' },
    ]);
    expect(scope.getState($total)).toBe(60);
  });

  test('пустое поле возраста не превращает ребёнка в младенца', async () => {
    const scope = await seed();

    await allSettled(Children.events.ageChanged, {
      scope,
      params: { id: 'child-2', payload: 7 },
    });
    await allSettled(Children.events.ageChanged, {
      scope,
      params: { id: 'child-2', payload: Number.NaN },
    });

    expect(scope.getState(Children.$instances)['child-2']?.age).toBe(7);
    expect(scope.getState($total)).toBe(180);
  });
});

test('a passenger id is not given twice, also after a removal', async () => {
  const scope = await seed();

  await allSettled(passengerRemoved, {
    scope,
    params: { kind: 'child', id: 'child-2' },
  });
  await allSettled(passengerAdded, { scope, params: 'child' });
  await allSettled(passengerAdded, { scope, params: 'adult' });

  const ids = scope.getState($booking)!.passengers.map(({ id }) => id);

  expect(ids).toEqual(['adult-1', 'child-3', 'adult-4']);
  expect(new Set(ids).size).toBe(ids.length);
});
