import { single } from '@effector-tools/models';
import { allSettled, fork } from 'effector';
import { describe, expect, test } from 'vitest';
import type { PassengerDocument } from '../types';
import { document } from './document';

const military: PassengerDocument = {
  type: 'military-ticket',
  documentNumber: '42',
  category: 'cadet',
  startDate: new Date(2020, 0, 1),
  notServed: false,
};

describe('document on its own', () => {
  test('a reducer is a plain function', () => {
    expect(document.events.notServedChanged(military, true)).toEqual({
      ...military,
      notServed: true,
      startDate: null,
    });
    // Returning the mark keeps what is left of the document.
    expect(
      document.events.notServedChanged(
        { ...military, notServed: true, startDate: null },
        false,
      ),
    ).toMatchObject({ notServed: false, startDate: null, category: 'cadet' });
  });

  test('a document without the mark does not change', () => {
    const passport: PassengerDocument = {
      type: 'national-id',
      documentNumber: '1',
    };

    expect(document.events.notServedChanged(passport, true)).toBe(passport);
  });

  test('runs as a single instance, without a passenger and a form', async () => {
    const Document = single({ name: 'document-test', ...document });
    const scope = fork();

    await allSettled(Document.update, { scope, params: military });
    await allSettled(Document.events.notServedChanged, { scope, params: true });

    expect(scope.getState(Document.$state)).toMatchObject({
      notServed: true,
      startDate: null,
    });
  });
});
