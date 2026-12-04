import { lens, model } from '@effector-tools/models';
import { createEvent, createStore, sample } from 'effector';
import type {
  ForeignId,
  MilitaryTicket,
  Passenger,
  PassengerDocument,
} from '../types';

type DocumentType = PassengerDocument['type'];

export function getDefaultDocument(type: DocumentType): PassengerDocument {
  switch (type) {
    case 'foreign-id':
      return { type, documentNumber: '', citizenship: null };
    case 'military-ticket':
    case 'serviceman-ticket':
      return {
        type,
        documentNumber: '',
        notServed: false,
        startDate: null,
        category: null,
      };
    default:
      return { type, documentNumber: '' };
  }
}

export function createPassenger(): Passenger {
  return {
    firstname: '',
    lastname: '',
    middlename: null,
    hasMiddlename: true,
    gender: null,
    birthday: null,
    isChild: false,
    seat: 50,
    document: getDefaultDocument('national-id'),
  };
}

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

/**
 * An edit of the document that makes sense only for some of its types. For
 * another type the passenger is returned as is — nothing changes.
 */
function editDocument<Type extends DocumentType, Value>(
  types: readonly Type[],
  fn: (
    value: Value,
    document: Extract<PassengerDocument, { type: Type }>,
  ) => Partial<Extract<PassengerDocument, { type: Type }>>,
) {
  return (passenger: Passenger, value: Value): Passenger => {
    const { document } = passenger;

    if (!(types as readonly DocumentType[]).includes(document.type)) {
      return passenger;
    }

    const matched = document as Extract<PassengerDocument, { type: Type }>;

    return { ...passenger, document: { ...matched, ...fn(value, matched) } };
  };
}

const MILITARY = ['military-ticket', 'serviceman-ticket'] as const;

export const Passengers = model({
  name: 'passengers',
  defaults: createPassenger(),
  events: {
    // A passenger without a middle name has no middle name to keep.
    middlenameToggled: (passenger, hasMiddlename: boolean) => ({
      ...passenger,
      hasMiddlename,
      middlename: hasMiddlename ? passenger.middlename : null,
    }),
    // The date is given together with "today", so the reducer stays pure.
    birthdayChanged: (
      passenger,
      { birthday, now }: { birthday: Date | null; now: Date },
    ) => ({ ...passenger, birthday, isChild: isChildAt(birthday, now) }),

    // Another type of document is another set of fields: it starts empty.
    documentTypeChanged: (passenger, type: DocumentType) =>
      passenger.document.type === type
        ? passenger
        : { ...passenger, document: getDefaultDocument(type) },
    documentNumberChanged: (passenger, documentNumber: string) => ({
      ...passenger,
      document: { ...passenger.document, documentNumber },
    }),
    citizenshipEdited: editDocument(
      ['foreign-id'],
      (citizenship: ForeignId['citizenship']) => ({ citizenship }),
    ),
    categoryEdited: editDocument(
      MILITARY,
      (category: MilitaryTicket['category']) => ({ category }),
    ),
    startDateEdited: editDocument(MILITARY, (startDate: Date | null) => ({
      startDate,
    })),
    // Without a mark about the service there is no date of its start.
    notServedEdited: editDocument(
      MILITARY,
      (notServed: boolean, { startDate }) => ({
        notServed,
        startDate: notServed ? null : startDate,
      }),
    ),
  },
});

export const passengersAmountSet = createEvent<number>();

export const $passengersCount = lens(Passengers).$count;
/** Passengers in the order of the list — what is sent and what is validated. */
export const $passengers = lens(Passengers).$items;

// Ids are never reused: a passenger added after a deletion is a new one.
const $lastId = createStore(0);

// The amount is the whole list: `set` keeps the passengers that stay as they
// are, drops the ones from the end and creates the missing ones.
const amountChanged = sample({
  clock: passengersAmountSet,
  source: { state: Passengers.$state, lastId: $lastId },
  fn: ({ state: { ids, instances }, lastId }, amount) => {
    const count = Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)) : 0;
    const kept = ids.slice(0, count);
    const added = Array.from(
      { length: count - kept.length },
      (_, index) => `p${lastId + index + 1}`,
    );

    return {
      lastId: lastId + added.length,
      items: [
        ...kept.map(id => ({ id, data: instances[id]! })),
        ...added.map(id => ({ id })),
      ],
    };
  },
});

sample({
  clock: amountChanged,
  fn: ({ items }) => items,
  target: Passengers.set,
});
sample({ clock: amountChanged, fn: ({ lastId }) => lastId, target: $lastId });
