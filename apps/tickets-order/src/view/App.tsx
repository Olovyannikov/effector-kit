import { useModel } from '@effector-kit/react';
import {
  bookingModel,
  calculatePrice,
  calculateTotal,
  currentBooking,
} from '../model';
import { AdultCard, ChildCard } from './PassengerCard';

export function App() {
  // A `single()` lens resolves to one entity (or `undefined`), not an array.
  const booking = useModel(bookingModel, currentBooking);

  if (!booking) {
    return null;
  }

  const total = calculateTotal(booking.passengers);

  return (
    <main className="app">
      <h1>Tickets order</h1>
      <p className="muted">{booking.route}</p>

      <ul className="passengers">
        {/* A union ref is resolved to entities tagged with `variant`. */}
        {booking.passengers.map(passenger => (
          <li key={`${passenger.variant}:${passenger.id}`}>
            {passenger.variant === 'adult' ? (
              <AdultCard passenger={passenger} />
            ) : (
              <ChildCard passenger={passenger} />
            )}
            <div className="card-footer">
              <span>${calculatePrice(passenger)}</span>
              <button
                type="button"
                aria-label={`Remove ${passenger.id}`}
                onClick={() =>
                  booking.onPassengerRemoved({
                    kind: passenger.variant,
                    id: passenger.id,
                  })
                }
              >
                Remove
              </button>
            </div>
          </li>
        ))}
      </ul>

      <div className="actions">
        <button type="button" onClick={() => booking.onAdultAdded()}>
          + Adult
        </button>
        <button type="button" onClick={() => booking.onChildAdded()}>
          + Child
        </button>
        <button
          type="button"
          disabled={booking.passengers.length === 0}
          onClick={() => booking.onDocumentsCleared()}
        >
          Clear documents
        </button>
      </div>

      <p className="total" data-testid="total">
        {booking.passengers.length} passengers · ${total}
      </p>
    </main>
  );
}
