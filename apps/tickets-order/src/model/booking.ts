import { createEvent, sample } from 'effector';
import {
  contract,
  define,
  model,
  ref,
  union,
  type TString,
} from '@effector-kit/models';
import { createId } from './id';
import { adultModel, childModel } from './passengers';

export type PassengerKind = 'adult' | 'child';

export const bookingModel = model({
  contract: contract({
    route: define.store(define.schema<TString>(), ''),
  })(),
  fn: ({ route }) => {
    // The booking does not own passengers: it tracks instances of two
    // different models as one collection.
    const passengers = ref(union({ adult: adultModel, child: childModel }));

    const adultAdded = createEvent();
    const childAdded = createEvent();
    const passengerRemoved = createEvent<{ kind: PassengerKind; id: string }>();
    const documentsCleared = createEvent();

    const adultCreated = sample({
      clock: adultAdded,
      fn: () => createId('adult'),
    });
    const childCreated = sample({
      clock: childAdded,
      fn: () => createId('child'),
    });

    sample({
      clock: adultCreated,
      fn: id => ({ id, data: { name: '', passport: '' } }),
      target: adultModel.create,
    });
    sample({ clock: adultCreated, target: passengers.add.adult });

    sample({
      clock: childCreated,
      fn: id => ({ id, data: { name: '', birthCertificate: '', age: 5 } }),
      target: childModel.create,
    });
    sample({ clock: childCreated, target: passengers.add.child });

    sample({
      clock: passengerRemoved,
      filter: ({ kind }) => kind === 'adult',
      fn: ({ id }) => id,
      target: [passengers.remove.adult, adultModel.delete],
    });
    sample({
      clock: passengerRemoved,
      filter: ({ kind }) => kind === 'child',
      fn: ({ id }) => id,
      target: [passengers.remove.child, childModel.delete],
    });

    // One action, a different target for every variant of the union.
    sample({
      clock: documentsCleared,
      fn: () => '',
      target: passengers.lens.match({
        adult: adult => adult.passport.target(),
        child: child => child.birthCertificate.target(),
      }),
    });

    return {
      route,
      passengers,
      adultAdded,
      childAdded,
      passengerRemoved,
      documentsCleared,
    };
  },
});
