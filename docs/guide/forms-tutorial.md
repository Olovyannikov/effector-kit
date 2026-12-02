# Tutorial: an order form

This page builds an order form step by step: fields, rules, sending to a
server, an error that comes back, and a list of items. The result runs
below; its code is in [`apps/form`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/form).

<Demo app="form" title="Order form · @effector-tools/forms" :height="640" />

## 1. A form

A form is described once, at module level. `initial` gives the fields and
their types, `name` must be unique: the state is stored under it.

```ts
// order.ts
import { form } from '@effector-tools/forms';

export const order = form({
  name: 'order',
  initial: { customer: '', email: '', comment: '' },
});
```

Nothing has to be created or mounted. The state appears with the first
write and lives in the scope, like any Effector store.

## 2. Fields

`useField` gives everything one input needs. The component subscribes to its
own field: typing a name rerenders neither the form nor the other fields.

```tsx
import { useField } from '@effector-tools/forms/react';
import { order } from './order';

interface Props {
  field: 'customer' | 'email' | 'comment';
  label: string;
}

export function TextField({ field, label }: Props) {
  const { value, error, change, blur } = useField(order, field);

  return (
    <label>
      {label}
      <input
        value={value}
        aria-invalid={error !== undefined}
        onChange={event => change(event.target.value)}
        onBlur={blur}
      />
      {error && <span role="alert">{error}</span>}
    </label>
  );
}
```

`field` is checked against the form: `useField(order, 'phone')` is a type
error, and `value` has the type of the field.

## 3. Rules

A rule is a pure function that returns an error message, or nothing when the
value is fine. A field takes one rule or a list; the first broken one wins.
`required` is a ready-made rule.

```ts
import { form, required } from '@effector-tools/forms';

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
  validateOn: 'blur',
});
```

`validateOn: 'blur'` is the usual behaviour of a form: an error appears when
the user leaves the field, and from then on follows every keystroke. The
other modes are `'submit'` (the default) and `'change'`; see
[Validation](./forms#validation).

A rule can also be a schema of zod, valibot or any other library with
[Standard Schema](https://standardschema.dev) — put it in place of the
function.

## 4. Sending

`order.submit()` checks the whole form. If it is valid, `submitted` fires
with the values; otherwise `rejected` does and the errors are shown. The
sending itself is an ordinary effect.

```ts
import { type ValuesOf } from '@effector-tools/forms';
import { createEffect, sample } from 'effector';

export type OrderValues = ValuesOf<typeof order>;

export const placeOrderFx = createEffect(async (values: OrderValues) => {
  const response = await api.placeOrder(values);

  return { emailError: response.emailError ?? null };
});

// `submitted` fires only when the form is valid.
sample({
  clock: order.submitted,
  fn: ({ values }) => values,
  target: placeOrderFx,
});
```

In React `useForm` gives the handler for `<form>` and the flags of the form.
It rerenders when a flag changes, not on every keystroke.

```tsx
import { useForm } from '@effector-tools/forms/react';
import { useUnit } from 'effector-react';

export function OrderForm() {
  const { onSubmit, isDirty, reset } = useForm(order);
  const placing = useUnit(placeOrderFx.pending);

  return (
    <form noValidate onSubmit={onSubmit}>
      <TextField field="customer" label="Name" />
      <TextField field="email" label="Email" />
      <TextField field="comment" label="Comment" />

      <button type="button" disabled={!isDirty} onClick={() => reset()}>
        Reset
      </button>
      <button type="submit" disabled={placing}>
        Place order
      </button>
    </form>
  );
}
```

## 5. An error from the server

Some checks only the server can make: the address is taken, the promo code
has expired. Put such an error into the field with `setErrors` — it is shown
like any other and stays until the user changes the field.

```ts
// The server refused the address: the error goes into the field.
sample({
  clock: placeOrderFx.doneData,
  filter: ({ emailError }) => emailError !== null,
  fn: ({ emailError }) => ({ errors: { email: emailError } }),
  target: order.setErrors,
});

// The order is accepted: the form returns to its initial state.
sample({
  clock: placeOrderFx.doneData,
  filter: ({ emailError }) => emailError === null,
  fn: () => ({}),
  target: order.reset,
});
```

## 6. A check on the server while filling in

An error after sending comes late: the user has filled in the whole form.
Whether an address is taken can be found out earlier, with an asynchronous
rule. It returns a promise with an error message:

```ts
export const checkEmailFx = createEffect(async (email: string) => {
  const { taken } = await api.checkEmail(email);

  return taken ? 'This address already has an order' : null;
});

export const order = form({
  // ...
  validateAsync: { email: value => checkEmailFx(value) },
});
```

The rule starts when the field has passed the ordinary rules — there is no
request for `ann@` — and its result belongs to the value it was asked for:
an answer that comes after the user has typed something else is ignored.

`submit` waits for the check. If the user presses the button while the
address is being checked, `submitted` fires when the answer comes, and only
if it is fine. The field and the form tell what is going on:

```tsx
const { value, error, validating, change, blur } = useField(order, field);

{validating ? <span>Checking…</span> : error && <span role="alert">{error}</span>}
```

```tsx
const { onSubmit, isSubmitting } = useForm(order);

<button type="submit" disabled={placing || isSubmitting}>
  {isSubmitting ? 'Checking…' : 'Place order'}
</button>
```

The error from step 5 stays: the server has the last word when the order is
placed.

## 7. A list of items

An order has items, and their number is not known in advance. A list is a
set of rows with their own fields and rules.

```ts
export const order = form({
  name: 'order',
  initial: { customer: '', email: '', comment: '' },
  validate: {
    /* ... */
  },
  lists: {
    items: {
      initial: { title: '', qty: 1 },
      validate: {
        title: required('Name the item'),
        qty: value => (value >= 1 ? null : 'At least one'),
      },
    },
  },
  validateOn: 'blur',
});
```

`useList` gives the ids of the rows and the actions over them, `useListField`
one field of one row. Row ids are given by the form and are never reused, so
they are safe as keys.

```tsx
import { useList, useListField } from '@effector-tools/forms/react';

function Items() {
  const items = useList(order, 'items');

  return (
    <>
      {items.rowIds.map(row => (
        <ItemRow key={row} row={row} onRemove={() => items.remove(row)} />
      ))}
      <button type="button" onClick={() => items.append()}>
        Add item
      </button>
    </>
  );
}

function ItemRow({ row, onRemove }: { row: string; onRemove: () => void }) {
  const title = useListField(order, 'items', row, 'title');
  const qty = useListField(order, 'items', row, 'qty');

  return (
    <div>
      <input
        value={title.value}
        onChange={event => title.change(event.target.value)}
        onBlur={title.blur}
      />
      <input
        type="number"
        value={qty.value}
        onChange={event => qty.change(event.target.valueAsNumber)}
        onBlur={qty.blur}
      />
      <button type="button" onClick={onRemove}>
        ×
      </button>
      {title.error && <span role="alert">{title.error}</span>}
    </div>
  );
}
```

The values of the form now contain the rows:
`{ customer, email, comment, items: [{ title, qty }] }`. `submit` checks
them together with the fields.

## 8. Saved data

To edit a saved order, pass it to `reset`. The values become the new initial
ones, so the form is not "dirty" until the user changes something — and a
later `reset()` returns to them, not to an empty form.

```ts
sample({
  clock: loadOrderFx.doneData,
  fn: saved => ({
    values: { customer: saved.customer, email: saved.email },
    lists: { items: saved.items },
  }),
  target: order.reset,
});
```

## 9. Tests

The form is tested without React and without a browser: fire events in a
scope, replace the effect, read what was sent.

```ts
import { allSettled, fork } from 'effector';
import { expect, test } from 'vitest';

test('a valid form is sent with its rows', async () => {
  const sent: OrderValues[] = [];
  const scope = fork({
    handlers: [
      // the check of the address is replaced too: the test makes no requests
      [checkEmailFx, () => null],
      [
        placeOrderFx,
        (values: OrderValues) => {
          sent.push(values);

          return { emailError: null };
        },
      ],
    ],
  });

  await allSettled(order.change, {
    scope,
    params: { field: 'customer', value: 'Ann' },
  });
  await allSettled(order.change, {
    scope,
    params: { field: 'email', value: 'ann@example.com' },
  });
  await allSettled(order.lists.items.append, {
    scope,
    params: { values: { title: 'Tea', qty: 2 } },
  });
  await allSettled(order.submit, { scope, params: {} });

  expect(sent).toEqual([
    {
      customer: 'Ann',
      email: 'ann@example.com',
      comment: '',
      items: [{ title: 'Tea', qty: 2 }],
    },
  ]);
});
```

## What next

- [Forms](./forms) — the reference: every unit, validation modes, a schema of
  the whole form, several instances of one form
- [`apps/form`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/form) — this form with styles and tests
