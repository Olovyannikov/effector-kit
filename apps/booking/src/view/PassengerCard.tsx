import { useUnit } from 'effector-react';
import { useModel, type UnionView } from '@effector-tools/models/react';
import {
  passengerRemoved,
  priceOf,
  Passengers,
  type PassengerRef,
} from '../model';

type Passenger = UnionView<typeof Passengers.models>;

export function PassengerCard({ passenger }: { passenger: PassengerRef }) {
  const view = useModel(Passengers, passenger);
  const onRemove = useUnit(passengerRemoved);

  if (!view) {
    return null;
  }

  const price = priceOf(view);

  return (
    <li>
      {view.kind === 'adult' ? (
        <AdultFields passenger={view} />
      ) : (
        <ChildFields passenger={view} />
      )}
      <div className="card-footer">
        <span>${price}</span>
        <button
          type="button"
          aria-label={`Remove ${view.kind} ${view.instance.id}`}
          onClick={() => onRemove(passenger)}
        >
          Remove
        </button>
      </div>
    </li>
  );
}

interface AdultProps {
  passenger: Extract<Passenger, { kind: 'adult' }>;
}

function AdultFields({ passenger }: AdultProps) {
  const {
    instance: { id },
    nameChanged,
    passportChanged,
  } = passenger;

  return (
    <fieldset>
      <legend>Adult</legend>
      <label>
        Name
        <input
          aria-label={`Name of ${passenger.kind} ${id}`}
          value={passenger.name}
          onChange={event => nameChanged(event.target.value)}
        />
      </label>
      <label>
        Passport
        <input
          aria-label={`Passport of ${id}`}
          inputMode="numeric"
          placeholder="10 digits"
          value={passenger.passport}
          onChange={event => passportChanged(event.target.value)}
        />
      </label>
    </fieldset>
  );
}

interface ChildProps {
  passenger: Extract<Passenger, { kind: 'child' }>;
}

function ChildFields({ passenger }: ChildProps) {
  const {
    instance: { id },
    nameChanged,
    birthCertificateChanged,
    ageChanged,
  } = passenger;

  return (
    <fieldset>
      <legend>Child</legend>
      <label>
        Name
        <input
          aria-label={`Name of ${passenger.kind} ${id}`}
          value={passenger.name}
          onChange={event => nameChanged(event.target.value)}
        />
      </label>
      <label>
        Birth certificate
        <input
          aria-label={`Birth certificate of ${id}`}
          value={passenger.birthCertificate}
          onChange={event => birthCertificateChanged(event.target.value)}
        />
      </label>
      <label>
        Age
        <input
          aria-label={`Age of ${id}`}
          type="number"
          min={0}
          max={17}
          value={passenger.age}
          onChange={event => ageChanged(event.target.valueAsNumber)}
        />
      </label>
    </fieldset>
  );
}
