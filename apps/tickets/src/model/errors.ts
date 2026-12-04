import { computed } from '@effector-tools/models';
import { combine } from 'effector';
import { ValidationError } from 'yup';
import type { Passenger, PersonError } from '../types';
import { Passengers } from './passengers';
import { passengerSchema } from './schema';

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

export function validatePassenger(passenger: Passenger): PersonError {
  const errors = noErrors();

  try {
    passengerSchema.validateSync(passenger, { abortEarly: false });
  } catch (error) {
    if (!(error instanceof ValidationError)) {
      throw error;
    }

    // `document.category` → the field `category` of the document.
    for (const { path } of error.inner) {
      const [head, field] = (path ?? '').split('.');
      const message = `${field ?? head} is a required field`;

      if (head === 'document') {
        if (field !== undefined && field in errors.document) {
          errors.document[field as keyof PersonError['document']] = message;
        }
      } else if (head !== undefined && head in errors) {
        errors[head as Exclude<keyof PersonError, 'document'>] = message;
      }
    }
  }

  return errors;
}

/**
 * Errors of every passenger: a value computed for each instance. Only the
 * passenger that changed is validated again, and the errors never lag behind
 * the values.
 */
export const passengerErrors = computed(Passengers, validatePassenger);

/** The same in the order of the list — for the preview next to the form. */
export const $errorsList = combine(
  Passengers.$ids,
  passengerErrors.$instances,
  (ids, errors) => ids.map((id, index) => ({ index, errors: errors[id]! })),
);
