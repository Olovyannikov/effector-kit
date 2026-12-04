import { combine } from 'effector';
import { ValidationError } from 'yup';
import type { Passenger, PersonError } from '../types';
import { Passengers } from './passengers';
import { schema } from './schema';

const noErrors = (): PersonError => ({
  firstname: null,
  lastname: null,
  middlename: null,
  birthday: null,
  gender: null,
  document: {
    documentNumber: null,
    citizenship: null,
    category: null,
    startDate: null,
  },
});

export const emptyErrors: PersonError = noErrors();

// `[1].document.category` → passenger 1, field `document.category`.
const PATH = /^\[(\d+)]\.(.+)$/;

export function validatePassengers(passengers: Passenger[]): PersonError[] {
  const result = passengers.map(noErrors);

  try {
    schema.validateSync(passengers, { abortEarly: false });
  } catch (error) {
    if (!(error instanceof ValidationError)) {
      throw error;
    }

    for (const { path } of error.inner) {
      const match = path?.match(PATH);
      const errors = match ? result[Number(match[1])] : undefined;

      if (!match || errors === undefined) {
        continue;
      }

      const [head, field] = match[2]!.split('.');
      const message = `${field ?? head} is a required field`;

      if (head === 'document') {
        if (field !== undefined && field in errors.document) {
          errors.document[field as keyof PersonError['document']] = message;
        }
      } else if (head !== undefined && head in errors && head !== 'document') {
        errors[head as Exclude<keyof PersonError, 'document'>] = message;
      }
    }
  }

  return result;
}

/**
 * Errors of every passenger by id. Validation is synchronous, so the errors
 * never lag behind the values and need no state of their own.
 */
export const $errors = combine(
  Passengers.$ids,
  Passengers.$instances,
  (ids, instances) => {
    const errors = validatePassengers(ids.map(id => instances[id]!));

    return Object.fromEntries(ids.map((id, index) => [id, errors[index]!]));
  },
);

/** The same in the order of the list — for the preview next to the form. */
export const $errorsList = combine(Passengers.$ids, $errors, (ids, errors) =>
  ids.map((id, index) => ({ index, errors: errors[id]! })),
);
