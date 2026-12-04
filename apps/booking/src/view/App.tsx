import { useUnit } from 'effector-react';
import { $booking, $total, documentsCleared, passengerAdded } from '../model';
import { PassengerCard } from './PassengerCard';

export function App() {
  const { booking, total, onPassengerAdd, onDocumentsClear } = useUnit({
    booking: $booking,
    total: $total,
    onPassengerAdd: passengerAdded,
    onDocumentsClear: documentsCleared,
  });

  if (!booking) {
    return null;
  }

  return (
    <main className="app">
      <h1>Tickets order</h1>
      <p className="muted">{booking.route}</p>

      <ul className="passengers">
        {/* The booking holds references: every card resolves its own. */}
        {booking.passengers.map(passenger => (
          <PassengerCard
            key={`${passenger.kind}:${passenger.id}`}
            passenger={passenger}
          />
        ))}
      </ul>

      <div className="actions">
        <button type="button" onClick={() => onPassengerAdd('adult')}>
          + Adult
        </button>
        <button type="button" onClick={() => onPassengerAdd('child')}>
          + Child
        </button>
        <button
          type="button"
          disabled={booking.passengers.length === 0}
          onClick={() => onDocumentsClear()}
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
