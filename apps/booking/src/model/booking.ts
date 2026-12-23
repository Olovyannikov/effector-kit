import { combine, createEffect, createEvent, perform, sample } from 'effector';
import { model, ref } from '@effector-tools/models';
import {
  Adults,
  Children,
  Passengers,
  type PassengerKind,
  type PassengerRef,
} from './passengers';
import { calculateTotal, type PricedPassenger } from './price';

export const BOOKING_ID = 'current';

export const Bookings = model(
  { route: '', passengers: [] as PassengerRef[] },
  {
    passengersAdded: (booking, added: PassengerRef[]) => ({
      ...booking,
      passengers: [...booking.passengers, ...added],
    }),
  },
  { name: 'bookings' },
);

// The booking does not own passengers: it keeps references to them.
// A deleted passenger disappears from the booking by itself.
ref({ from: Bookings, field: 'passengers', to: Passengers });

/** The start of the application: the booking with its first passengers. */
export const appStarted = createEvent<{ passengers: PassengerKind[] }>();
export const passengersAdded = createEvent<PassengerKind[]>();
export const passengerAdded = passengersAdded.prepend((kind: PassengerKind) => [
  kind,
]);
export const passengerRemoved = createEvent<PassengerRef>();

const current = Bookings.instances.at(BOOKING_ID);
export const $booking = current.instance.$state;
export const $total = combine(
  $booking,
  Passengers.instances.$state,
  (booking, instances) =>
    calculateTotal(
      (booking?.passengers ?? []).flatMap(({ kind, id }): PricedPassenger[] => {
        if (!Object.hasOwn(instances[kind], id)) return [];
        return kind === 'adult'
          ? [{ kind }]
          : [{ kind, age: instances.child[id]!.age }];
      }),
    ),
);

sample({
  clock: appStarted,
  fn: () => ({ route: 'Amsterdam → Lisbon' }),
  target: current.instance.create,
});

sample({
  clock: appStarted,
  fn: ({ passengers }) => passengers,
  target: passengersAdded,
});

// Each addFx returns only its own ids, even if another booking adds
// passengers concurrently. Start both batches in the current scope.
const createPassengersFx = createEffect(
  async (kinds: PassengerKind[]): Promise<PassengerRef[]> => {
    const entries = (kind: PassengerKind) =>
      kinds.filter(item => item === kind).map(() => ({}));
    const [adults, children] = await Promise.all([
      Adults.instances.addFx(entries('adult')),
      Children.instances.addFx(entries('child')),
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

sample({ clock: createPassengersFx.doneData, target: current.passengersAdded });

sample({ clock: passengerRemoved, target: Passengers.instances.delete });

// One action, a different field for every kind of passenger.
export const documentsCleared = perform({
  source: $booking,
  target: {
    adults: Adults.passportChanged,
    children: Children.birthCertificateChanged,
  },
  action: (target, booking) => {
    if (!booking) return;
    target.adults({
      id: idsOf(booking.passengers, 'adult'),
      payload: '',
    });
    target.children({
      id: idsOf(booking.passengers, 'child'),
      payload: '',
    });
  },
});

function idsOf(refs: PassengerRef[], kind: PassengerKind): string[] {
  return refs.filter(passenger => passenger.kind === kind).map(({ id }) => id);
}
