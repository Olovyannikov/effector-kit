import { allSettled, fork, type Scope } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $errorsList,
  $passengers,
  $passengersCount,
  $rowIds,
  birthdayChanged,
  middlenameToggled,
  notServedChanged,
  order,
  passengerRemoved,
  passengersAmountSet,
} from './index';

const passengers = order.lists.passengers;

const setAmount = (scope: Scope, amount: number) =>
  allSettled(passengersAmountSet, { scope, params: amount });
const change = (
  scope: Scope,
  params: Parameters<typeof passengers.change>[0],
) => allSettled(passengers.change, { scope, params });
const ids = (scope: Scope) => scope.getState($rowIds);
const passenger = (scope: Scope, index = 0) =>
  scope.getState($passengers)[index]!;
const errors = (scope: Scope, index = 0) =>
  scope.getState($errorsList)[index]!.errors;

describe('количество пассажиров', () => {
  test('увеличение добавляет в конец, уменьшение убирает с конца', async () => {
    const scope = fork();

    await setAmount(scope, 3);
    expect(ids(scope)).toEqual(['r1', 'r2', 'r3']);

    await change(scope, { row: 'r1', field: 'firstname', value: 'Ann' });
    await setAmount(scope, 1);
    expect(ids(scope)).toEqual(['r1']);
    expect(passenger(scope).firstname).toBe('Ann');

    await setAmount(scope, 2);
    // Id не используются повторно: это новый пассажир, а не воскресший r2.
    expect(ids(scope)).toEqual(['r1', 'r4']);
    expect(scope.getState($passengersCount)).toBe(2);
  });

  test('удаление из середины не трогает остальных; номера идут по порядку списка', async () => {
    const scope = fork();
    await setAmount(scope, 3);

    await allSettled(passengerRemoved, { scope, params: 'r2' });

    expect(ids(scope)).toEqual(['r1', 'r3']);
    expect(scope.getState($errorsList).map(item => item.index)).toEqual([0, 1]);
  });

  test('пустое поле или мусор не удаляют пассажиров', async () => {
    const scope = fork();
    await setAmount(scope, 2);

    await setAmount(scope, Number.NaN);
    await setAmount(scope, Number.POSITIVE_INFINITY);

    expect(ids(scope)).toHaveLength(2);
  });
});

describe('документ', () => {
  test('смена типа начинает документ заново с полями этого типа', async () => {
    const scope = fork();
    await setAmount(scope, 1);
    await change(scope, {
      row: 'r1',
      field: 'document.documentNumber',
      value: '4510 123456',
    });

    await change(scope, {
      row: 'r1',
      field: 'document.type',
      value: 'military-ticket',
    });

    expect(passenger(scope).document).toEqual({
      type: 'military-ticket',
      documentNumber: '',
      notServed: false,
      startDate: null,
      category: null,
    });
  });

  test('правка поля чужого типа ничего не меняет', async () => {
    const scope = fork();
    await setAmount(scope, 1);
    const before = passenger(scope);

    await change(scope, {
      row: 'r1',
      field: 'document.citizenship',
      value: 'kz',
    });
    await change(scope, {
      row: 'r1',
      field: 'document.category',
      value: 'cadet',
    });

    expect(passenger(scope)).toBe(before);
  });

  test('поля военного документа в превью идут в порядке эталона', async () => {
    const scope = fork();
    await setAmount(scope, 1);
    await change(scope, {
      row: 'r1',
      field: 'document.type',
      value: 'military-ticket',
    });

    expect(Object.keys(passenger(scope).document)).toEqual([
      'type',
      'documentNumber',
      'notServed',
      'startDate',
      'category',
    ]);
  });

  test('«нет отметки о службе» сбрасывает дату начала службы', async () => {
    const scope = fork();
    await setAmount(scope, 1);
    await change(scope, {
      row: 'r1',
      field: 'document.type',
      value: 'serviceman-ticket',
    });
    await change(scope, {
      row: 'r1',
      field: 'document.startDate',
      value: new Date(2020, 0, 1),
    });

    await allSettled(notServedChanged, {
      scope,
      params: { row: 'r1', notServed: true },
    });

    expect(passenger(scope).document).toMatchObject({
      notServed: true,
      startDate: null,
    });
  });
});

describe('пассажир', () => {
  test('«нет отчества» очищает отчество', async () => {
    const scope = fork();
    await setAmount(scope, 1);
    await change(scope, { row: 'r1', field: 'middlename', value: 'Ivanovna' });

    await allSettled(middlenameToggled, {
      scope,
      params: { row: 'r1', hasMiddlename: false },
    });

    expect(passenger(scope)).toMatchObject({
      hasMiddlename: false,
      middlename: null,
    });
  });

  test('ребёнок определяется по дате рождения', async () => {
    const scope = fork();
    await setAmount(scope, 1);
    const now = new Date(2026, 5, 15);
    const born = (birthday: Date | null) =>
      allSettled(birthdayChanged, {
        scope,
        params: { row: 'r1', birthday, now },
      });

    await born(new Date(2012, 5, 16));
    expect(passenger(scope).isChild).toBe(true);

    await born(new Date(2012, 5, 15));
    expect(passenger(scope).isChild).toBe(false);

    await born(null);
    expect(passenger(scope).isChild).toBe(false);
  });
});

describe('ошибки', () => {
  test('новый пассажир проверяется сразу: обязательные поля, без лишних', async () => {
    const scope = fork();
    await setAmount(scope, 1);

    expect(errors(scope)).toEqual({
      firstname: 'firstname is a required field',
      lastname: 'lastname is a required field',
      middlename: 'middlename is a required field',
      birthday: 'birthday is a required field',
      gender: 'gender is a required field',
      document: {
        documentNumber: 'documentNumber is a required field',
        citizenship: null,
        category: null,
        startDate: null,
      },
    });
  });

  test('ошибки следуют за значениями и относятся к своему пассажиру', async () => {
    const scope = fork();
    await setAmount(scope, 2);

    await change(scope, { row: 'r2', field: 'firstname', value: 'Ann' });
    await change(scope, { row: 'r2', field: 'lastname', value: 'Lee' });
    await change(scope, { row: 'r2', field: 'gender', value: 'f' });
    await allSettled(middlenameToggled, {
      scope,
      params: { row: 'r2', hasMiddlename: false },
    });

    expect(errors(scope, 1)).toMatchObject({
      firstname: null,
      lastname: null,
      middlename: null,
      gender: null,
    });
    expect(errors(scope, 0).firstname).toBe('firstname is a required field');
  });

  test('поля документа обязательны только для своего типа', async () => {
    const scope = fork();
    await setAmount(scope, 1);
    const setType = (value: 'foreign-id' | 'military-ticket') =>
      change(scope, { row: 'r1', field: 'document.type', value });

    await setType('foreign-id');
    expect(errors(scope).document).toMatchObject({
      citizenship: 'citizenship is a required field',
      category: null,
    });

    await setType('military-ticket');
    expect(errors(scope).document).toMatchObject({
      citizenship: null,
      category: 'category is a required field',
      startDate: 'startDate is a required field',
    });

    await allSettled(notServedChanged, {
      scope,
      params: { row: 'r1', notServed: true },
    });
    expect(errors(scope).document.startDate).toBeNull();
  });

  test('форма с ошибками не отправляется; заполненная отправляет пассажиров с их документами', async () => {
    const scope = fork();
    const sent: unknown[] = [];
    const { createWatch } = await import('effector');
    createWatch({
      unit: order.submitted,
      scope,
      fn: ({ values }) => sent.push(values.passengers),
    });
    await setAmount(scope, 1);

    await allSettled(order.submit, { scope, params: {} });
    expect(sent).toEqual([]);

    await change(scope, { row: 'r1', field: 'firstname', value: 'Ann' });
    await change(scope, { row: 'r1', field: 'lastname', value: 'Lee' });
    await change(scope, { row: 'r1', field: 'gender', value: 'f' });
    await allSettled(middlenameToggled, {
      scope,
      params: { row: 'r1', hasMiddlename: false },
    });
    await allSettled(birthdayChanged, {
      scope,
      params: {
        row: 'r1',
        birthday: new Date(1990, 0, 1),
        now: new Date(2026, 0, 1),
      },
    });
    await change(scope, {
      row: 'r1',
      field: 'document.type',
      value: 'foreign-id',
    });
    await change(scope, {
      row: 'r1',
      field: 'document.documentNumber',
      value: 'N1',
    });
    await change(scope, {
      row: 'r1',
      field: 'document.citizenship',
      value: 'kz',
    });
    await allSettled(order.submit, { scope, params: {} });

    expect(sent).toEqual([
      [
        {
          firstname: 'Ann',
          lastname: 'Lee',
          middlename: null,
          hasMiddlename: false,
          gender: 'f',
          birthday: new Date(1990, 0, 1),
          isChild: false,
          seat: 50,
          document: {
            type: 'foreign-id',
            documentNumber: 'N1',
            citizenship: 'kz',
          },
        },
      ],
    ]);
  });
});
