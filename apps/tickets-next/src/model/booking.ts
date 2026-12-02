import { combine, createEvent, createStore, sample } from 'effector';
import { model, ref } from '@olovyannikov/effector-models';
import {
  Adults,
  Children,
  passengers,
  type PassengerKind,
  type PassengerRef,
} from './passengers';
import { calculateTotal } from './price';

export const BOOKING_ID = 'current';

interface Booking {
  route: string;
  passengers: PassengerRef[];
}

export const Bookings = model({
  name: 'bookings',
  defaults: { route: '', passengers: [] } as Booking,
  events: {
    passengerAdded: (booking, passenger: PassengerRef) => ({
      ...booking,
      passengers: [...booking.passengers, passenger],
    }),
  },
});

// The booking does not own passengers: it keeps references to them.
// A deleted passenger disappears from the booking by itself.
ref({ from: Bookings, field: 'passengers', to: passengers });

export const appStarted = createEvent();
export const passengerAdded = createEvent<PassengerKind>();
export const passengerRemoved = createEvent<PassengerRef>();
export const documentsCleared = createEvent();

const $lastPassengerId = createStore(0);

export const $booking = Bookings.$instances.map(
  bookings => bookings[BOOKING_ID] ?? null,
);
export const $total = combine(
  $booking,
  passengers.$instances,
  (booking, instances) =>
    calculateTotal(
      (booking?.passengers ?? []).map(passenger =>
        passenger.kind === 'adult'
          ? { variant: 'adult' as const }
          : {
              variant: 'child' as const,
              age: instances.child[passenger.id]?.age ?? 0,
            },
      ),
    ),
);

sample({
  clock: appStarted,
  fn: () => ({ id: BOOKING_ID, data: { route: 'Amsterdam → Lisbon' } }),
  target: Bookings.create,
});

const passengerCreated = sample({
  clock: passengerAdded,
  source: $lastPassengerId,
  fn: (lastId, kind): PassengerRef => ({ kind, id: `${kind}-${lastId + 1}` }),
});

sample({
  clock: passengerCreated,
  source: $lastPassengerId,
  fn: lastId => lastId + 1,
  target: $lastPassengerId,
});

sample({
  clock: passengerCreated,
  filter: passenger => passenger.kind === 'adult',
  fn: ({ id }) => ({ id }),
  target: Adults.create,
});

sample({
  clock: passengerCreated,
  filter: passenger => passenger.kind === 'child',
  fn: ({ id }) => ({ id }),
  target: Children.create,
});

sample({
  clock: passengerCreated,
  fn: passenger => ({ id: BOOKING_ID, payload: passenger }),
  target: Bookings.events.passengerAdded,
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
