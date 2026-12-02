import { useUnit } from 'effector-react';
import {
  useModel,
  type UnionModelView,
} from '@olovyannikov/effector-models/react';
import {
  calculatePrice,
  passengerRemoved,
  passengers,
  type PassengerRef,
} from '../model';

type Passenger = UnionModelView<typeof passengers.models>;

export function PassengerCard({ passenger }: { passenger: PassengerRef }) {
  // One hook for a passenger of any kind: `kind` narrows `state` and `events`.
  const view = useModel(passengers, passenger);
  const onRemove = useUnit(passengerRemoved);

  if (!view) {
    return null;
  }

  const price =
    view.kind === 'adult'
      ? calculatePrice({ variant: 'adult' })
      : calculatePrice({ variant: 'child', age: view.state.age });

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
          aria-label={`Remove ${view.id}`}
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
  const { id, state: adult, events } = passenger;
  const { nameChanged, passportChanged } = events;

  return (
    <fieldset>
      <legend>Adult</legend>
      <label>
        Name
        <input
          aria-label={`Name of ${id}`}
          value={adult.name}
          onChange={event => nameChanged(event.target.value)}
        />
      </label>
      <label>
        Passport
        <input
          aria-label={`Passport of ${id}`}
          inputMode="numeric"
          placeholder="10 digits"
          value={adult.passport}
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
  const { id, state: child, events } = passenger;
  const { nameChanged, birthCertificateChanged, ageChanged } = events;

  return (
    <fieldset>
      <legend>Child</legend>
      <label>
        Name
        <input
          aria-label={`Name of ${id}`}
          value={child.name}
          onChange={event => nameChanged(event.target.value)}
        />
      </label>
      <label>
        Birth certificate
        <input
          aria-label={`Birth certificate of ${id}`}
          value={child.birthCertificate}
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
          value={child.age}
          onChange={event => ageChanged(event.target.valueAsNumber)}
        />
      </label>
    </fieldset>
  );
}
