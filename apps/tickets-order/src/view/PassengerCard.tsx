import type { ReactModelEntity } from '@effector-kit/react';
import type { adultModel, childModel } from '../model';

interface AdultProps {
  passenger: ReactModelEntity<typeof adultModel>;
}

export function AdultCard({ passenger }: AdultProps) {
  return (
    <fieldset>
      <legend>Adult</legend>
      <label>
        Name
        <input
          aria-label={`Name of ${passenger.id}`}
          value={passenger.name}
          onChange={event => passenger.onNameChanged(event.target.value)}
        />
      </label>
      <label>
        Passport
        <input
          aria-label={`Passport of ${passenger.id}`}
          inputMode="numeric"
          placeholder="10 digits"
          value={passenger.passport}
          onChange={event => passenger.onPassportChanged(event.target.value)}
        />
      </label>
    </fieldset>
  );
}

interface ChildProps {
  passenger: ReactModelEntity<typeof childModel>;
}

export function ChildCard({ passenger }: ChildProps) {
  return (
    <fieldset>
      <legend>Child</legend>
      <label>
        Name
        <input
          aria-label={`Name of ${passenger.id}`}
          value={passenger.name}
          onChange={event => passenger.onNameChanged(event.target.value)}
        />
      </label>
      <label>
        Birth certificate
        <input
          aria-label={`Birth certificate of ${passenger.id}`}
          value={passenger.birthCertificate}
          onChange={event =>
            passenger.onBirthCertificateChanged(event.target.value)
          }
        />
      </label>
      <label>
        Age
        <input
          aria-label={`Age of ${passenger.id}`}
          type="number"
          min={0}
          max={17}
          value={passenger.age}
          onChange={event => passenger.onAgeChanged(event.target.valueAsNumber)}
        />
      </label>
    </fieldset>
  );
}
