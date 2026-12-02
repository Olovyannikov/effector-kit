import { createEvent, sample } from 'effector';
import { bookingModel } from './booking';

const BOOKING_ID = 'current';

export const appStarted = createEvent();

// The screen works with one booking, created explicitly on application start.
export const currentBooking = bookingModel.lens.ids(BOOKING_ID).single();

sample({
  clock: appStarted,
  fn: () => ({ id: BOOKING_ID, data: { route: 'Amsterdam → Lisbon' } }),
  target: bookingModel.create,
});
