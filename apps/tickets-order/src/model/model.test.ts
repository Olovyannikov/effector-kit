import { allSettled, fork, type Scope, type Store } from 'effector';
import { describe, expect, test } from 'vitest';
import { adultModel, bookingModel, childModel } from './index';

async function createBooking(scope: Scope, id: string) {
  await allSettled(bookingModel.create, {
    scope,
    params: { id, data: { route: 'AMS → LIS' } },
  });
}

const booking = (id: string) => bookingModel.lens.ids(id);
const ids = (scope: Scope, model: { $instances: Store<object> }) =>
  Object.keys(scope.getState(model.$instances));

describe('tickets booking model', () => {
  test('creates passengers of both kinds and tracks them in the booking', async () => {
    const scope = fork();

    await createBooking(scope, 'b1');
    await allSettled(booking('b1').adultAdded.target(), { scope });
    await allSettled(booking('b1').childAdded.target(), { scope });

    expect(ids(scope, adultModel)).toHaveLength(1);
    expect(ids(scope, childModel)).toHaveLength(1);
  });

  test('clears documents of tracked passengers only', async () => {
    const scope = fork();

    await createBooking(scope, 'b1');
    await allSettled(booking('b1').adultAdded.target(), { scope });
    await allSettled(booking('b1').childAdded.target(), { scope });
    await allSettled(adultModel.create, {
      scope,
      params: { id: 'stranger', data: { name: 'X', passport: '42' } },
    });
    await allSettled(adultModel.lens.passportChanged.target(), {
      scope,
      params: '12ab34',
    });
    await allSettled(childModel.lens.birthCertificateChanged.target(), {
      scope,
      params: 'II-AB',
    });

    await allSettled(booking('b1').documentsCleared.target(), { scope });

    const adults = scope.getState(adultModel.$instances);
    const [tracked] = ids(scope, adultModel).filter(id => id !== 'stranger');

    expect(adults[tracked!]).toMatchObject({ passport: '' });
    expect(adults['stranger']).toMatchObject({ passport: '1234' });
    expect(Object.values(scope.getState(childModel.$instances))).toMatchObject([
      { birthCertificate: '' },
    ]);
  });

  test('removes a passenger from the booking together with its instance', async () => {
    const scope = fork();

    await createBooking(scope, 'b1');
    await allSettled(booking('b1').adultAdded.target(), { scope });
    await allSettled(booking('b1').childAdded.target(), { scope });

    const [adultId] = ids(scope, adultModel);

    await allSettled(booking('b1').passengerRemoved.target(), {
      scope,
      params: { kind: 'adult', id: adultId! },
    });

    expect(ids(scope, adultModel)).toEqual([]);
    expect(ids(scope, childModel)).toHaveLength(1);
  });
});
