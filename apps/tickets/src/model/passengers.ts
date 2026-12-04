import {
  DEFAULT_FORM_ID,
  form,
  required,
  type ValuesOf,
  variants,
} from '@effector-tools/forms';
import { createEvent, sample } from 'effector';
import type { ForeignId, MilitaryTicket, PersonError } from '../types';

const need = (field: string) => required(`${field} is a required field`);

const military = {
  documentNumber: '',
  category: null as MilitaryTicket['category'],
  startDate: null as Date | null,
  notServed: false,
};

// The passengers of an order are rows of a form. A document is a group whose
// fields depend on its type: `variants` keeps only the fields of the current
// type, and switching the type starts the document over.
export const order = form({
  name: 'tickets',
  initial: {},
  lists: {
    passengers: {
      initial: {
        firstname: '',
        lastname: '',
        middlename: null as string | null,
        hasMiddlename: true,
        gender: null as 'm' | 'f' | null,
        birthday: null as Date | null,
        isChild: false,
        seat: 50,
        document: variants('type', {
          'national-id': { documentNumber: '' },
          'birth-id': { documentNumber: '' },
          'foreign-id': {
            documentNumber: '',
            citizenship: null as ForeignId['citizenship'],
          },
          'international-id': { documentNumber: '' },
          'military-ticket': military,
          'seaman-id': { documentNumber: '' },
          'serviceman-ticket': military,
        }),
      },
      validate: {
        firstname: need('firstname'),
        lastname: need('lastname'),
        middlename: (value, passenger) =>
          passenger.hasMiddlename && !value
            ? 'middlename is a required field'
            : null,
        gender: need('gender'),
        birthday: need('birthday'),
        'document.documentNumber': need('documentNumber'),
        // The rules below run only for the types of documents that have the
        // field: for the others the field does not exist.
        'document.citizenship': need('citizenship'),
        'document.category': need('category'),
        'document.startDate': (value, { document }) =>
          'notServed' in document && !document.notServed && value === null
            ? 'startDate is a required field'
            : null,
      },
    },
  },
  // Errors follow every change; `validate` after adding passengers shows
  // them for the new cards at once, as the reference application does.
  validateOn: 'change',
});

export type Passenger = ValuesOf<typeof order>['passengers'][number];

const passengers = order.lists.passengers;

export const passengersAmountSet = createEvent<number>();
export const passengerRemoved = passengers.remove.prepend((row: string) => ({
  row,
}));
export const middlenameToggled = createEvent<{
  row: string;
  hasMiddlename: boolean;
}>();
/** The date comes together with "today", so the model stays pure. */
export const birthdayChanged = createEvent<{
  row: string;
  birthday: Date | null;
  now: Date;
}>();
export const notServedChanged = createEvent<{
  row: string;
  notServed: boolean;
}>();

const $form = order.model.$instances.map(
  instances => instances[DEFAULT_FORM_ID] ?? order.initialState,
);

export const $rowIds = $form.map(state => state.lists.passengers.ids);
export const $passengersCount = $rowIds.map(ids => ids.length);
/** Passengers in the order of the cards — what would be sent. */
export const $passengers = $form.map(
  state => order.getValues(state).passengers,
);

const amountOf = (amount: number): number =>
  Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)) : 0;

// More passengers: new rows at the end, checked at once.
sample({
  clock: passengersAmountSet,
  source: $rowIds,
  filter: (ids, amount) => amountOf(amount) > ids.length,
  fn: (ids, amount) => amountOf(amount) - ids.length,
  target: [
    passengers.append.prepend((count: number) => ({ count })),
    order.validate.prepend(() => {}),
  ],
});

// Fewer passengers: the rows from the end go away.
sample({
  clock: passengersAmountSet,
  source: $rowIds,
  filter: (ids, amount) => amountOf(amount) < ids.length,
  fn: (ids, amount) => ({ row: ids.slice(amountOf(amount)) }),
  target: passengers.remove,
});

// A passenger without a middle name has no middle name to keep.
sample({
  clock: middlenameToggled,
  fn: ({ row, hasMiddlename }) => ({
    row,
    field: 'hasMiddlename' as const,
    value: hasMiddlename,
  }),
  target: passengers.change,
});
sample({
  clock: middlenameToggled,
  filter: ({ hasMiddlename }) => !hasMiddlename,
  fn: ({ row }) => ({ row, field: 'middlename' as const, value: null }),
  target: passengers.change,
});

const CHILD_AGE = 14;

function isChildAt(birthday: Date | null, now: Date): boolean {
  if (birthday === null) {
    return false;
  }

  const age = now.getFullYear() - birthday.getFullYear();
  const hadBirthday =
    now.getMonth() > birthday.getMonth() ||
    (now.getMonth() === birthday.getMonth() &&
      now.getDate() >= birthday.getDate());

  return (hadBirthday ? age : age - 1) < CHILD_AGE;
}

sample({
  clock: birthdayChanged,
  fn: ({ row, birthday }) => ({
    row,
    field: 'birthday' as const,
    value: birthday,
  }),
  target: passengers.change,
});
sample({
  clock: birthdayChanged,
  fn: ({ row, birthday, now }) => ({
    row,
    field: 'isChild' as const,
    value: isChildAt(birthday, now),
  }),
  target: passengers.change,
});

// Without a mark about the service there is no date of its start.
sample({
  clock: notServedChanged,
  fn: ({ row, notServed }) => ({
    row,
    field: 'document.notServed' as const,
    value: notServed,
  }),
  target: passengers.change,
});
sample({
  clock: notServedChanged,
  filter: ({ notServed }) => notServed,
  fn: ({ row }) => ({
    row,
    field: 'document.startDate' as const,
    value: null,
  }),
  target: passengers.change,
});

type RowErrors = Partial<Record<string, string>>;

/** Errors of a row in the shape the preview shows: every field, `null` when fine. */
export function toPersonError(errors: RowErrors): PersonError {
  const at = (field: string): string | null => errors[field] ?? null;

  return {
    firstname: at('firstname'),
    lastname: at('lastname'),
    middlename: at('middlename'),
    birthday: at('birthday'),
    gender: at('gender'),
    document: {
      documentNumber: at('document.documentNumber'),
      citizenship: at('document.citizenship'),
      category: at('document.category'),
      startDate: at('document.startDate'),
    },
  };
}

/** Errors in the order of the cards — for the preview next to the form. */
export const $errorsList = $form.map(state =>
  state.lists.passengers.ids.map((id, index) => ({
    index,
    errors: toPersonError(state.lists.passengers.rows[id]!.errors),
  })),
);
