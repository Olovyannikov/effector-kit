import { combine, createEffect, createEvent, sample } from 'effector';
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

// Every kind gives the ids itself: `addFx` returns the ids of this call, so the
// booking references exactly the passengers it created — not an adult created
// somewhere else at the same moment. Both calls start before the first
// `await`, while the handler is still in its scope.
const createPassengersFx = createEffect(
  async (kinds: PassengerKind[]): Promise<PassengerRef[]> => {
    const count = (kind: PassengerKind) =>
      kinds.filter(item => item === kind).map(() => ({}));
    const [adults, children] = await Promise.all([
      Adults.addFx(count('adult')),
      Children.addFx(count('child')),
    ]);
    const next = { adult: 0, child: 0 };

    // Back in the order the kinds were asked in.
    return kinds.map(kind => ({
      kind,
      id: (kind === 'adult' ? adults : children)[next[kind]++]!,
    }));
  },
);

sample({ clock: passengersAdded, target: createPassengersFx });

const passengersCreated = createPassengersFx.doneData;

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
