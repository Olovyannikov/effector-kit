import { useUnit } from 'effector-react';
import {
  useInstanceEvents,
  useUnionInstance,
} from '@olovyannikov/effector-models/react';
import {
  Adults,
  calculatePrice,
  Children,
  passengerRemoved,
  passengers,
  type PassengerRef,
} from '../model';

export function PassengerCard({ passenger }: { passenger: PassengerRef }) {
  // `kind` narrows the type of `state`.
  const instance = useUnionInstance(passengers, passenger);
  const { onRemove } = useUnit({ onRemove: passengerRemoved });

  if (!instance) {
    return null;
  }

  const price =
    instance.kind === 'adult'
      ? calculatePrice({ variant: 'adult' })
      : calculatePrice({ variant: 'child', age: instance.state.age });

  return (
    <li>
      {instance.kind === 'adult' ? (
        <AdultFields id={instance.id} adult={instance.state} />
      ) : (
        <ChildFields id={instance.id} child={instance.state} />
      )}
      <div className="card-footer">
        <span>${price}</span>
        <button
          type="button"
          aria-label={`Remove ${instance.id}`}
          onClick={() => onRemove(passenger)}
        >
          Remove
        </button>
      </div>
    </li>
  );
}

interface AdultProps {
  id: string;
  adult: (typeof Adults)['defaults'];
}

function AdultFields({ id, adult }: AdultProps) {
  const { nameChanged, passportChanged } = useInstanceEvents(Adults, id);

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
  id: string;
  child: (typeof Children)['defaults'];
}

function ChildFields({ id, child }: ChildProps) {
  const { nameChanged, birthCertificateChanged, ageChanged } =
    useInstanceEvents(Children, id);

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
