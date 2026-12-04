import {
  allSettled,
  createWatch,
  type EventCallable,
  fork,
  serialize,
} from 'effector';
import { expect, expectTypeOf, test } from 'vitest';

import { type Applied, model, part, single } from '../lib';

const address = part({
  defaults: { city: '', zip: '' },
  events: {
    cityChanged: (state, city: string) =>
      state.city === city ? state : { city, zip: '' },
  },
});

const document = part({
  defaults: {
    notServed: false,
    startDate: null as string | null,
    address: address.defaults,
  },
  events: {
    notServedChanged: (state, notServed: boolean) =>
      notServed
        ? { ...state, notServed, startDate: null }
        : { ...state, notServed },
    cleared: state => ({ ...state, startDate: null }),
  },
  parts: { address },
});

test('редьюсеры части — обычные функции', () => {
  expect(
    document.events.notServedChanged(
      { ...document.defaults, startDate: '2020-01-01' },
      true,
    ),
  ).toEqual({ ...document.defaults, notServed: true, startDate: null });
});

test('single: описание в одном экземпляре, события без id', async () => {
  const Document = single({ name: 'part-single-document', ...document });
  const scope = fork();

  await allSettled(Document.update, {
    scope,
    params: { startDate: '2020-01-01' },
  });
  await allSettled(Document.events.notServedChanged, { scope, params: true });

  expect(scope.getState(Document.$state)).toEqual({
    ...document.defaults,
    notServed: true,
    startDate: null,
  });

  // Вложенная часть: событие меняет только своё поле.
  await allSettled(Document.parts.address.events.cityChanged, {
    scope,
    params: 'Lisbon',
  });

  expect(scope.getState(Document.parts.address.$state)).toEqual({
    city: 'Lisbon',
    zip: '',
  });
  expect(scope.getState(Document.$state).notServed).toBe(true);

  // Ничего не поменялось — ссылка та же.
  const before = scope.getState(Document.$state);

  await allSettled(Document.parts.address.events.cityChanged, {
    scope,
    params: 'Lisbon',
  });
  await allSettled(Document.update, { scope, params: { notServed: true } });
  expect(scope.getState(Document.$state)).toBe(before);

  expect(serialize(scope)).toEqual({
    'effector-models:single:part-single-document': before,
  });

  await allSettled(Document.reset, { scope });
  expect(scope.getState(Document.$state)).toBe(document.defaults);

  expectTypeOf(Document.events.notServedChanged).toEqualTypeOf<
    EventCallable<boolean>
  >();
  expectTypeOf(Document.events.cleared).toEqualTypeOf<EventCallable<void>>();
});

test('model: то же описание как коллекция', async () => {
  const Documents = model({ name: 'part-collection-documents', ...document });
  const scope = fork();

  await allSettled(Documents.create, {
    scope,
    params: [{ id: 'a', data: { startDate: '2020-01-01' } }, { id: 'b' }],
  });
  await allSettled(Documents.events.notServedChanged, {
    scope,
    params: { id: 'a', payload: true },
  });
  await allSettled(Documents.parts.address.events.cityChanged, {
    scope,
    params: { id: ['a', 'b'], payload: 'Porto' },
  });

  expect(scope.getState(Documents.$instances)).toEqual({
    a: {
      notServed: true,
      startDate: null,
      address: { city: 'Porto', zip: '' },
    },
    b: {
      notServed: false,
      startDate: null,
      address: { city: 'Porto', zip: '' },
    },
  });
});

test('parts: часть в поле экземпляра, вложенность и факт applied', async () => {
  const Passengers = model({
    name: 'part-passengers',
    defaults: { name: '', document: document.defaults },
    events: { renamed: (passenger, name: string) => ({ ...passenger, name }) },
    parts: { document },
  });
  const scope = fork();
  const applied: Applied<unknown>[] = [];

  createWatch({
    unit: Passengers.applied,
    scope,
    fn: fact => applied.push(fact),
  });

  await allSettled(Passengers.create, {
    scope,
    params: [{ id: 'p1', data: { name: 'Ann' } }, { id: 'p2' }],
  });

  const untouched = scope.getState(Passengers.$instances).p2;

  await allSettled(Passengers.parts.document.events.notServedChanged, {
    scope,
    params: { id: 'p1', payload: true },
  });
  await allSettled(Passengers.parts.document.parts.address.events.cityChanged, {
    scope,
    params: { id: 'p1', payload: 'Lisbon' },
  });

  const { p1, p2 } = scope.getState(Passengers.$instances);

  expect(p1).toEqual({
    name: 'Ann',
    document: {
      notServed: true,
      startDate: null,
      address: { city: 'Lisbon', zip: '' },
    },
  });
  expect(p2).toBe(untouched);
  expect(applied.map(fact => fact.action)).toEqual([
    'document.notServedChanged',
    'document.address.cityChanged',
  ]);

  // Событие части без изменений не трогает экземпляр; отсутствующий id — в `missed`.
  const missed: string[][] = [];

  createWatch({
    unit: Passengers.missed,
    scope,
    fn: ({ ids }) => missed.push(ids),
  });
  await allSettled(Passengers.parts.document.parts.address.events.cityChanged, {
    scope,
    params: { id: ['p1', 'nobody'], payload: 'Lisbon' },
  });

  expect(scope.getState(Passengers.$instances).p1).toBe(p1);
  expect(missed).toEqual([['nobody']]);

  expectTypeOf(Passengers.parts.document.events.notServedChanged).toEqualTypeOf<
    EventCallable<{ id: string | readonly string[]; payload: boolean }>
  >();
});

test('parts: часть должна совпадать с типом поля', () => {
  model({
    name: 'part-types',
    defaults: { name: '', document: { number: '' } },
    // @ts-expect-error у поля `document` другой тип значения
    parts: { document },
  });
  model({
    name: 'part-types-2',
    defaults: { name: '' },
    // @ts-expect-error такого поля нет
    parts: { document },
  });
});
