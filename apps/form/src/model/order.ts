import { form, required, type ValuesOf } from '@olovyannikov/effector-forms';
import { createEffect, createStore, sample } from 'effector';

// The form is described once, at module level. A rule is a pure function:
// an error message, or nothing when the value is fine.
export const order = form({
  name: 'order',
  initial: { customer: '', email: '', comment: '' },
  validate: {
    customer: required('Enter a name'),
    email: [
      required('Enter an email'),
      value => (/^\S+@\S+\.\S+$/.test(value) ? null : 'This is not an email'),
    ],
  },
  // Rows of the form: every row has its own fields and rules.
  lists: {
    items: {
      initial: { title: '', qty: 1 },
      validate: {
        title: required('Name the item'),
        qty: value => (value >= 1 ? null : 'At least one'),
      },
    },
  },
  // Errors appear when a field loses focus, and then follow every change.
  validateOn: 'blur',
});

export type OrderValues = ValuesOf<typeof order>;

export interface OrderResult {
  /** A field error from the server, if the order was not accepted. */
  emailError: string | null;
}

// A stand-in for the server: it answers in a second and refuses one address.
export const placeOrderFx = createEffect<OrderValues, OrderResult>(
  async values => {
    await new Promise(resolve => setTimeout(resolve, 1000));

    return {
      emailError:
        values.email === 'taken@example.com'
          ? 'This address already has an order'
          : null,
    };
  },
);

export const $placing = placeOrderFx.pending;
/** The last accepted order, to show what the form has produced. */
export const $placed = createStore<OrderValues | null>(null);

// `submitted` fires only when the form is valid.
sample({
  clock: order.submitted,
  fn: ({ values }) => values,
  target: placeOrderFx,
});

// An error from the server is put into the field like any other error.
sample({
  clock: placeOrderFx.doneData,
  filter: ({ emailError }) => emailError !== null,
  fn: ({ emailError }) => ({ errors: { email: emailError } }),
  target: order.setErrors,
});

sample({
  clock: placeOrderFx.done,
  filter: ({ result }) => result.emailError === null,
  fn: ({ params }) => params,
  target: $placed,
});

sample({
  clock: placeOrderFx.done,
  filter: ({ result }) => result.emailError === null,
  fn: () => ({}),
  target: order.reset,
});
