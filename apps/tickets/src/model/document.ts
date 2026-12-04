import { part } from '@effector-tools/models';
import type { PassengerDocument } from '../types';

// The logic of a document lives apart from the passenger and from the form:
// it is tested on its own and mounted into the `document` group of a row.
export const document = part({
  defaults: { type: 'national-id', documentNumber: '' } as PassengerDocument,
  events: {
    // Without a mark about the service there is no date of its start.
    notServedChanged: (state, notServed: boolean) => {
      if (!('notServed' in state)) {
        return state;
      }

      return notServed
        ? { ...state, notServed, startDate: null }
        : { ...state, notServed };
    },
  },
});
