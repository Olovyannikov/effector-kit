import { part, single } from '@effector-tools/models';
import { allSettled, type EventCallable, fork } from 'effector';
import { expect, expectTypeOf, test } from 'vitest';

import { DEFAULT_FORM_ID, form, group, required, variants } from '../lib';

type Document =
  | { type: 'passport'; number: string }
  | {
      type: 'military';
      number: string;
      startDate: string | null;
      notServed: boolean;
    };

// Логика документа описана отдельно от формы и от пассажира.
const document = part({
  defaults: { type: 'passport', number: '' } as Document,
  events: {
    notServedChanged: (state, notServed: boolean) => {
      if (state.type !== 'military') {
        return state;
      }

      return notServed
        ? { ...state, notServed, startDate: null }
        : { ...state, notServed };
    },
  },
});

const geo = part({
  defaults: { lat: 0, lng: 0 },
  events: { reset: () => ({ lat: 0, lng: 0 }) },
});

const address = part({
  defaults: { city: '', zip: '', geo: geo.defaults },
  events: {
    cityChanged: (state, city: string) =>
      state.city === city ? state : { ...state, city, zip: '' },
  },
  parts: { geo },
});

const order = form({
  name: 'parts-order',
  initial: { customer: '', address: group(address) },
  validate: { 'address.zip': required('Enter a zip') },
  lists: {
    passengers: {
      initial: {
        name: '',
        document: variants(
          'type',
          {
            passport: { number: '' },
            military: {
              number: '',
              startDate: null as string | null,
              notServed: false,
            },
          },
          { part: document },
        ),
      },
      validate: {
        'document.startDate': (value, { document: current }) =>
          current.type === 'military' && !current.notServed && value === null
            ? 'Enter a date'
            : null,
      },
    },
  },
  validateOn: 'change',
});

const passengers = order.lists.passengers;
const stateOf = (scope: ReturnType<typeof fork>) =>
  scope.getState(order.model.$instances)[DEFAULT_FORM_ID]!;

test('часть проверяется отдельно: как функция и как единственный экземпляр', async () => {
  const military: Document = {
    type: 'military',
    number: '1',
    startDate: '2020-01-01',
    notServed: false,
  };

  expect(document.events.notServedChanged(military, true)).toEqual({
    ...military,
    notServed: true,
    startDate: null,
  });

  const Document = single({ name: 'parts-document', ...document });
  const scope = fork();

  await allSettled(Document.update, { scope, params: military });
  await allSettled(Document.events.notServedChanged, { scope, params: true });

  expect(scope.getState(Document.$state)).toMatchObject({
    notServed: true,
    startDate: null,
  });
});

test('часть в группе строки: событие меняет поля группы одной записью', async () => {
  const scope = fork();

  await allSettled(passengers.append, { scope, params: { count: 2 } });

  const [first, second] = stateOf(scope).lists.passengers.ids as [
    string,
    string,
  ];

  await allSettled(passengers.patch, {
    scope,
    params: {
      row: first,
      values: { 'document.type': 'military', 'document.startDate': '2020' },
    },
  });
  await allSettled(passengers.parts.document.events.notServedChanged, {
    scope,
    params: { row: first, payload: true },
  });

  const { rows } = stateOf(scope).lists.passengers;

  expect(rows[first]!.values).toMatchObject({
    'document.notServed': true,
    'document.startDate': null,
  });
  // Правило видит оба поля сразу: ошибки про дату нет.
  expect(rows[first]!.errors).toEqual({});

  // Вариант без этих полей: редьюсер возвращает то же значение — записи нет.
  const before = stateOf(scope);

  await allSettled(passengers.parts.document.events.notServedChanged, {
    scope,
    params: { row: second, payload: true },
  });
  await allSettled(passengers.parts.document.events.notServedChanged, {
    scope,
    params: { row: 'nobody', payload: true },
  });

  expect(stateOf(scope)).toBe(before);
});

test('group(part): поля и вложенные группы из части, события на каждом уровне', async () => {
  const scope = fork();

  expect(order.initialState.values).toEqual({
    customer: '',
    'address.city': '',
    'address.zip': '',
    'address.geo.lat': 0,
    'address.geo.lng': 0,
  });

  await allSettled(order.patch, {
    scope,
    params: {
      values: { 'address.zip': '1000', 'address.geo.lat': 5 },
    },
  });
  await allSettled(order.parts.address.events.cityChanged, {
    scope,
    params: { payload: 'Lisbon' },
  });
  await allSettled(order.parts.address.parts.geo.events.reset, {
    scope,
    params: {},
  });

  expect(order.getValues(stateOf(scope))).toMatchObject({
    address: { city: 'Lisbon', zip: '', geo: { lat: 0, lng: 0 } },
  });
  // Изменённое частью поле проверено: `validateOn: 'change'`.
  expect(stateOf(scope).errors).toEqual({ 'address.zip': 'Enter a zip' });
});

test('типы событий частей', () => {
  expectTypeOf(passengers.parts.document.events.notServedChanged).toEqualTypeOf<
    EventCallable<{ id?: string; row: string; payload: boolean }>
  >();
  expectTypeOf(order.parts.address.events.cityChanged).toEqualTypeOf<
    EventCallable<{ id?: string; payload: string }>
  >();
  expectTypeOf(order.parts.address.parts.geo.events.reset).toEqualTypeOf<
    EventCallable<{ id?: string; payload?: undefined }>
  >();
  expectTypeOf<ReturnType<typeof order.getValues>['address']>().toEqualTypeOf<{
    city: string;
    zip: string;
    geo: { lat: number; lng: number };
  }>();
});
