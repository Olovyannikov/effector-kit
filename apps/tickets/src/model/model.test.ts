import { allSettled, fork, type Scope } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $errorsList,
  $passengers,
  $passengersCount,
  passengerErrors,
  Passengers,
  passengersAmountSet,
} from './index';

const setAmount = (scope: Scope, amount: number) =>
  allSettled(passengersAmountSet, { scope, params: amount });
const ids = (scope: Scope) => scope.getState(Passengers.$ids);
const passenger = (scope: Scope, id: string) =>
  scope.getState(Passengers.$instances)[id]!;

describe('количество пассажиров', () => {
  test('увеличение добавляет в конец, уменьшение убирает с конца', async () => {
    const scope = fork();

    await setAmount(scope, 3);
    expect(ids(scope)).toEqual(['p1', 'p2', 'p3']);

    await allSettled(Passengers.update, {
      scope,
      params: { id: 'p1', data: { firstname: 'Ann' } },
    });
    const first = passenger(scope, 'p1');

    await setAmount(scope, 1);
    expect(ids(scope)).toEqual(['p1']);
    // Оставшийся пассажир — тот же объект: его карточка не перерисовывается.
    expect(passenger(scope, 'p1')).toBe(first);

    await setAmount(scope, 2);
    // Id не используются повторно: это новый пассажир, а не воскресший p2.
    expect(ids(scope)).toEqual(['p1', 'p4']);
    expect(scope.getState($passengersCount)).toBe(2);
  });

  test('удаление из середины не трогает остальных; номера идут по порядку списка', async () => {
    const scope = fork();
    await setAmount(scope, 3);

    await allSettled(Passengers.delete, { scope, params: 'p2' });

    expect(ids(scope)).toEqual(['p1', 'p3']);
    expect(scope.getState($errorsList).map(item => item.index)).toEqual([0, 1]);
  });

  test('мусор вместо числа — ноль пассажиров', async () => {
    const scope = fork();
    await setAmount(scope, 2);

    await setAmount(scope, Number.NaN);

    expect(ids(scope)).toEqual([]);
  });
});

describe('документ', () => {
  test('смена типа начинает документ заново с полями этого типа', async () => {
    const scope = fork();
    await setAmount(scope, 1);
    await allSettled(Passengers.events.documentNumberChanged, {
      scope,
      params: { id: 'p1', payload: '4510 123456' },
    });

    await allSettled(Passengers.events.documentTypeChanged, {
      scope,
      params: { id: 'p1', payload: 'military-ticket' },
    });

    expect(passenger(scope, 'p1').document).toEqual({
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
    const before = passenger(scope, 'p1');

    await allSettled(Passengers.events.citizenshipEdited, {
      scope,
      params: { id: 'p1', payload: 'kz' },
    });
    await allSettled(Passengers.events.categoryEdited, {
      scope,
      params: { id: 'p1', payload: 'cadet' },
    });

    expect(passenger(scope, 'p1')).toBe(before);
  });

  test('«нет отметки о службе» сбрасывает дату начала службы', async () => {
    const scope = fork();
    await setAmount(scope, 1);
    await allSettled(Passengers.events.documentTypeChanged, {
      scope,
      params: { id: 'p1', payload: 'serviceman-ticket' },
    });
    await allSettled(Passengers.events.startDateEdited, {
      scope,
      params: { id: 'p1', payload: new Date(2020, 0, 1) },
    });

    await allSettled(Passengers.events.notServedEdited, {
      scope,
      params: { id: 'p1', payload: true },
    });

    expect(passenger(scope, 'p1').document).toMatchObject({
      notServed: true,
      startDate: null,
    });
  });
});

describe('пассажир', () => {
  test('«нет отчества» очищает отчество', async () => {
    const scope = fork();
    await setAmount(scope, 1);
    await allSettled(Passengers.update, {
      scope,
      params: { id: 'p1', data: { middlename: 'Ivanovna' } },
    });

    await allSettled(Passengers.events.middlenameToggled, {
      scope,
      params: { id: 'p1', payload: false },
    });

    expect(passenger(scope, 'p1')).toMatchObject({
      hasMiddlename: false,
      middlename: null,
    });
  });

  test('ребёнок определяется по дате рождения', async () => {
    const scope = fork();
    await setAmount(scope, 1);
    const now = new Date(2026, 5, 15);
    const born = (birthday: Date | null) =>
      allSettled(Passengers.events.birthdayChanged, {
        scope,
        params: { id: 'p1', payload: { birthday, now } },
      });

    await born(new Date(2012, 5, 16));
    expect(passenger(scope, 'p1').isChild).toBe(true);

    await born(new Date(2012, 5, 15));
    expect(passenger(scope, 'p1').isChild).toBe(false);

    await born(null);
    expect(passenger(scope, 'p1').isChild).toBe(false);
  });
});

describe('ошибки', () => {
  test('пустой пассажир: обязательные поля, без лишних', async () => {
    const scope = fork();
    await setAmount(scope, 1);

    expect(scope.getState(passengerErrors.$instances).p1).toEqual({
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

    await allSettled(Passengers.update, {
      scope,
      params: {
        id: 'p2',
        data: { firstname: 'Ann', lastname: 'Lee', gender: 'f' },
      },
    });
    await allSettled(Passengers.events.middlenameToggled, {
      scope,
      params: { id: 'p2', payload: false },
    });

    const errors = scope.getState(passengerErrors.$instances);
    expect(errors.p2).toMatchObject({
      firstname: null,
      lastname: null,
      middlename: null,
      gender: null,
    });
    expect(errors.p1?.firstname).toBe('firstname is a required field');
  });

  test('поля документа обязательны только для своего типа', async () => {
    const scope = fork();
    await setAmount(scope, 1);
    const documentErrors = () =>
      scope.getState(passengerErrors.$instances).p1!.document;

    await allSettled(Passengers.events.documentTypeChanged, {
      scope,
      params: { id: 'p1', payload: 'foreign-id' },
    });
    expect(documentErrors()).toMatchObject({
      citizenship: 'citizenship is a required field',
      category: null,
    });

    await allSettled(Passengers.events.documentTypeChanged, {
      scope,
      params: { id: 'p1', payload: 'military-ticket' },
    });
    expect(documentErrors()).toMatchObject({
      citizenship: null,
      category: 'category is a required field',
      startDate: 'startDate is a required field',
    });

    await allSettled(Passengers.events.notServedEdited, {
      scope,
      params: { id: 'p1', payload: true },
    });
    expect(documentErrors().startDate).toBeNull();
  });

  test('список пассажиров отдаётся в порядке карточек', async () => {
    const scope = fork();
    await setAmount(scope, 2);
    await allSettled(Passengers.update, {
      scope,
      params: { id: 'p2', data: { firstname: 'Bob' } },
    });

    expect(scope.getState($passengers).map(item => item.firstname)).toEqual([
      '',
      'Bob',
    ]);
  });
});
