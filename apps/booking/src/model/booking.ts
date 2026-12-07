import { combine, createEvent, createStore, sample } from 'effector';
import { collection, ref } from '@effector-tools/models';
import {
  Adults,
  Children,
  passengers,
  type PassengerKind,
  type PassengerRef,
} from './passengers';
import { calculateTotal, type PricedPassenger } from './price';

export const BOOKING_ID = 'current';

interface Booking {
  route: string;
  passengers: PassengerRef[];
}

export const Bookings = collection({
  name: 'bookings',
  defaults: { route: '', passengers: [] } as Booking,
  events: {
    passengersAdded: (booking, added: PassengerRef[]) => ({
      ...booking,
      passengers: [...booking.passengers, ...added],
    }),
  },
});

// The booking does not own passengers: it keeps references to them.
// A deleted passenger disappears from the booking by itself.
ref({ from: Bookings, field: 'passengers', to: passengers });

/** The start of the application: the booking with its first passengers. */
export const appStarted = createEvent<{ passengers: PassengerKind[] }>();
export const passengersAdded = createEvent<PassengerKind[]>();
export const passengerAdded = passengersAdded.prepend((kind: PassengerKind) => [
  kind,
]);
export const passengerRemoved = createEvent<PassengerRef>();
export const documentsCleared = createEvent();

// The ids are made here, not by `add`: the booking references a passenger in
// the same step it is created, and `add` reports its ids only through
// `created` — a fact that fires for any creation, also one that has nothing
// to do with the booking.
const $lastPassengerId = createStore(0);

export const $booking = Bookings.$instances.map(
  bookings => bookings[BOOKING_ID] ?? null,
);
export const $total = combine(
  $booking,
  passengers.$instances,
  (booking, instances) =>
    calculateTotal(
      (booking?.passengers ?? []).flatMap((passenger): PricedPassenger[] => {
        if (passenger.kind === 'adult') {
          return [{ kind: 'adult' }];
        }

        const state = instances.child[passenger.id];

        return state ? [{ kind: 'child', state }] : [];
      }),
    ),
);

sample({
  clock: appStarted,
  fn: () => ({ id: BOOKING_ID, data: { route: 'Amsterdam → Lisbon' } }),
  target: Bookings.create,
});

sample({
  clock: appStarted,
  fn: ({ passengers }) => passengers,
  target: passengersAdded,
});

const passengersCreated = sample({
  clock: passengersAdded,
  source: $lastPassengerId,
  fn: (lastId, kinds): PassengerRef[] =>
    kinds.map((kind, index) => ({ kind, id: `${kind}-${lastId + index + 1}` })),
});

sample({
  clock: passengersCreated,
  source: $lastPassengerId,
  fn: (lastId, created) => lastId + created.length,
  target: $lastPassengerId,
});

// The union routes every instance to the model of its kind.
sample({ clock: passengersCreated, target: passengers.create });

sample({
  clock: passengersCreated,
  fn: added => ({ id: BOOKING_ID, payload: added }),
  target: Bookings.events.passengersAdded,
});

sample({ clock: passengerRemoved, target: passengers.delete });

// One action, a different field for every kind of passenger.
sample({
  clock: documentsCleared,
  source: $booking,
  fn: booking => ({
    id: idsOf(booking?.passengers ?? [], 'adult'),
    data: { passport: '' },
  }),
  target: Adults.update,
});

sample({
  clock: documentsCleared,
  source: $booking,
  fn: booking => ({
    id: idsOf(booking?.passengers ?? [], 'child'),
    data: { birthCertificate: '' },
  }),
  target: Children.update,
});

function idsOf(refs: PassengerRef[], kind: PassengerKind): string[] {
  return refs.filter(passenger => passenger.kind === kind).map(({ id }) => id);
}
