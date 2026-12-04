# Forms

`@effector-tools/forms` is a form library on top of
[keyed models](./keyed-models). A form is a model, the state of a form is one
immutable object, and every action is a pure reducer. Validation is
synchronous, so a `sample` in the same tick already sees the errors.

<Demo app="form" title="Order form · @effector-tools/forms" :height="640" />

New to the package? Start with the [tutorial](./forms-tutorial): it builds
this form step by step. Every export with its signature is listed in the
[API reference](./forms-api).

## Installation

```bash
pnpm add @effector-tools/forms @effector-tools/models effector
# React bindings
pnpm add effector-react react
# Solid bindings
pnpm add effector-solid solid-js
# Vue bindings
pnpm add effector-vue vue
```

Up to 0.3.0 the package was published as `@olovyannikov/effector-forms`.

## A form

Describe the form once, at module level: initial values and rules.

```ts
import { form, required } from '@effector-tools/forms';

export const order = form({
  name: 'order', // unique: the sid of the state is built from it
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

Fields are typed by `initial`: `order.change({ field: 'email', value: 1 })`
is a type error.

```ts
order.change({ field: 'customer', value: 'Ann' });
order.blur({ field: 'email' });
order.submit();

// Fires only when the form is valid.
sample({
  clock: order.submitted,
  fn: ({ values }) => values,
  target: placeOrderFx,
});

// An error from the server is put into the field like any other.
sample({
  clock: placeOrderFx.failData,
  fn: error => ({ errors: { email: error.message } }),
  target: order.setErrors,
});
```

| Unit | Payload | Behaviour |
| --- | --- | --- |
| `change` | `{ field, value }` | sets the value; validates according to `validateOn` |
| `patch` | `{ values }` | sets several fields in one write — for fields that change together |
| `blur` | `{ field }` | marks the field as touched |
| `setErrors` | `{ errors }` | sets errors, `null` clears one; such an error stays until the field changes or the whole form is checked |
| `validate` | — | checks the whole form without touching `touched` |
| `reset` | `{ values?, lists? }` | with arguments — loads new initial values; without — returns to the ones loaded last |
| `submit` | — | marks everything as touched and checks the form |
| `submitted` | `{ id, values, output }` | fact: the form was submitted and is valid; `output` is the result of the schema of the form |
| `rejected` | `{ id, state }` | fact: the form was submitted with errors |

`submitted` and `rejected` fire for every submit — two forms submitted in one
tick give two facts.

## Validation

A rule is a function that returns an error message, or nothing when the
value is fine. A field takes one rule or a list; the first broken one wins.
Any schema that implements [Standard Schema](https://standardschema.dev) is a
rule too, with no adapter and no dependency on the library.

```ts
const signup = form({
  name: 'signup',
  initial: { nick: '', password: '', repeat: '' },
  validate: {
    // a function
    password: value => (value.length >= 8 ? null : 'At least 8 characters'),
    // the second argument is all the values of the form
    repeat: (value, values) =>
      value === values.password ? null : 'Passwords differ',
    // a schema: zod 4, valibot, arktype — anything with Standard Schema
    nick: z.string().min(3, 'At least 3 characters'),
  },
});
```

`validateOn` decides when a field is checked for the first time:

| Value | First check |
| --- | --- |
| `'submit'` (default) | on submit |
| `'blur'` | when the field loses focus |
| `'change'` | when the field changes |

After its first check a field is rechecked on every change of the form, not
only of its own value — so a rule that reads another field never lags behind:
fix `password`, and the error of `repeat` goes away.

A rule that throws does not break the form: the message of the exception
becomes the error of the field.

A schema for the whole form goes into `schema`. Its errors are distributed by
path, to the closest known place:

| Path of the issue | Where the error goes |
| --- | --- |
| `['customer']`, `['tags', 0]` | the field `customer`, `tags` |
| `['items', 0, 'title']` | the field of the row |
| `['items']` | the list: `useList(form, 'items').error` |
| no path, or an unknown one | the form: `useForm(form).error` |

No error is dropped: a form with any of them is not valid and ends in
`rejected`. The errors of a list and of the form appear with the first submit
or `validate()`, and from then on follow every change.

```ts
const order = form({
  name: 'order',
  initial: { customer: '' },
  lists: { items: { initial: { title: '' } } },
  schema: z.object({
    customer: z.string().min(1, 'Enter a name'),
    items: z.array(z.object({ title: z.string().min(1, 'Name the item') })),
  }),
});
```

A schema may also change the values: trim a string, turn it into a number,
add a default. The form keeps what was entered — the fields show the text
the user typed — and `submitted` carries both: `values` as entered and
`output`, the result of the schema of the form.

```ts
const signup = form({
  name: 'signup',
  initial: { email: '', age: '' },
  schema: z.object({
    email: z.string().trim().toLowerCase().pipe(z.email('This is not an email')),
    age: z.coerce.number().min(18, 'Adults only'),
  }),
});

// output: { email: string; age: number }
sample({
  clock: signup.submitted,
  fn: ({ output }) => output,
  target: signUpFx,
});
```

The type of `output` is taken from the schema; `OutputOf<typeof signup>`
gives it by name. Without a schema `output` is the same as `values`. Only
the schema of the whole form gives an output: a schema used as a rule of one
field just checks.

Asynchronous schemas are not supported: the field (or the form, for
`schema`) shows an error saying so.

### Asynchronous rules

A check that needs a server — "this email is already taken" — goes into
`validateAsync`. The rule returns a promise with an error message, or
nothing when the value is fine:

```ts
const checkEmailFx = createEffect(async (email: string) => {
  const { taken } = await api.checkEmail(email);

  return taken ? 'This email is already taken' : null;
});

const signup = form({
  name: 'signup',
  initial: { email: '' },
  validate: { email: required('Enter an email') },
  validateAsync: { email: value => checkEmailFx(value) },
  validateOn: 'blur',
});
```

- An asynchronous rule starts when the field has passed the ordinary rules
  and the schema, at the moment `validateOn` names — there is no request for
  a value that is wrong anyway.
- A result belongs to the value it was requested for. When the field
  changes, the previous result is dropped, and a late answer is ignored.
- A value that was already checked is not checked again.
- A rejected promise becomes the error of the field.
- Rows of a list have their own `validateAsync`, with the same arguments as
  their ordinary rules.

`submit` waits for the checks: if the form passed the ordinary rules,
`submitted` or `rejected` fires when the last check finishes. Editing the
form while it waits cancels the submit.

```tsx
const email = useField(signup, 'email');
const { isValidating, isSubmitting } = useForm(signup);

email.validating; // this field is being checked
isValidating; // some field is being checked
isSubmitting; // the form was submitted and waits for the checks
```

`isValid` does not know about the checks in flight — combine it with
`isValidating` to disable a button. The form does not debounce or cancel
requests: use `validateOn: 'blur'`, or do it in your effect.

## React

```tsx
import { useField, useForm } from '@effector-tools/forms/react';

function EmailField() {
  const { value, error, change, blur } = useField(order, 'email');

  return (
    <label>
      Email
      <input
        value={value}
        onChange={event => change(event.target.value)}
        onBlur={blur}
      />
      {error && <span role="alert">{error}</span>}
    </label>
  );
}

function OrderForm() {
  const { onSubmit, isDirty, reset } = useForm(order);

  return (
    <form noValidate onSubmit={onSubmit}>
      <EmailField />
      <button type="button" disabled={!isDirty} onClick={() => reset()}>
        Reset
      </button>
      <button type="submit">Place order</button>
    </form>
  );
}
```

| Hook | Returns | Rerenders when |
| --- | --- | --- |
| `useField(form, field)` | `value`, `error`, `touched`, `dirty`, `validating`, `change`, `blur` | this field changes |
| `useForm(form)` | `isValid`, `isDirty`, `isValidating`, `isSubmitting`, `submitCount`, `error`, `submit`, `reset`, `validate`, `onSubmit` | one of the flags changes |
| `useList(form, list)` | `rowIds`, `error`, `append`, `remove`, `move` | the set or the order of rows changes |
| `useListField(form, list, row, field)` | the same as `useField` | this field of this row changes |
| `useListRow(form, list, row)` | `values`, `errors`, `touched` by the paths of the fields, `change`, `blur` | this row changes |
| `useFormValues(form)` | all the values | any value changes |

Typing in one field rerenders that field only: neither the form nor the
other fields.

## Solid

The same hooks for Solid, from `@effector-tools/forms/solid`, on top of
`effector-solid` (Solid 1.x).

```tsx
import { useField, useForm } from '@effector-tools/forms/solid';

function EmailField() {
  const email = useField(order, 'email');

  return (
    <label>
      Email
      <input
        value={email.value}
        onInput={event => email.change(event.currentTarget.value)}
        onBlur={email.blur}
      />
      <Show when={email.error}>
        <span role="alert">{email.error}</span>
      </Show>
    </label>
  );
}

function OrderForm() {
  const view = useForm(order);

  return (
    <form noValidate onSubmit={view.onSubmit}>
      <EmailField />
      <button type="button" disabled={!view.isDirty} onClick={() => view.reset()}>
        Reset
      </button>
      <button type="submit">Place order</button>
    </form>
  );
}
```

The names, the arguments and the fields of the results are the same as in
React. The differences follow from how Solid works — a component runs once:

- The results are read like `props`: `email.value`, `view.isDirty`. Each
  property is tracked when read; destructuring breaks the tracking.
- `useFormValues` returns an accessor: `useFormValues(order)()`.
- The id of the form and the id of a row may be functions:
  `useListField(order, 'items', () => props.row, 'title')`. The actions read
  them at the moment of the call.

## Vue

The same hooks for Vue 3, from `@effector-tools/forms/vue`, on top of
`effector-vue/composition`.

```vue
<script setup lang="ts">
import { useField, useForm } from '@effector-tools/forms/vue';

const email = useField(order, 'email');
const view = useForm(order);
</script>

<template>
  <form novalidate @submit="view.onSubmit">
    <label>
      Email
      <input
        :value="email.value"
        @input="email.change(($event.target as HTMLInputElement).value)"
        @blur="email.blur"
      />
      <span v-if="email.error" role="alert">{{ email.error }}</span>
    </label>
    <button type="button" :disabled="!view.isDirty" @click="view.reset()">
      Reset
    </button>
    <button type="submit">Place order</button>
  </form>
</template>
```

The names, the arguments and the fields of the results are the same as in
React. The differences:

- The results are plain objects read like `props`: `email.value`,
  `view.isDirty`. Each property is tracked when read; destructuring breaks
  the tracking. `email` is not a ref — `email.value` is the value of the
  field in a template too.
- `useFormValues` returns a `ComputedRef`.
- The id of the form and the id of a row may be refs or getters:
  `useListField(order, 'items', () => props.row, 'title')`. The actions read
  them at the moment of the call.

## Lists

A list is a set of rows with their own fields and rules — the items of an
order, the phones of a contact.

```ts
const order = form({
  name: 'order',
  initial: { customer: '' },
  lists: {
    items: {
      initial: { title: '', qty: 1 },
      validate: { title: required('Name the item') },
    },
  },
});

order.lists.items.append({ values: { title: 'Tea' } });
order.lists.items.change({ row: 'r1', field: 'qty', value: 2 });
order.lists.items.move({ row: 'r1', to: 0 });
order.lists.items.remove({ row: 'r1' });
```

A rule of a row gets three arguments: the value, the values of the row and
the values of the whole form. The name of a list must differ from the names
of the fields.

Row ids (`r1`, `r2`, …) are given by the form and are never reused, also
after `reset`, so they are safe as React keys. The values of the form contain the rows as an array:
`{ customer, items: [{ title, qty }] }`.

```tsx
import { useList, useListField } from '@effector-tools/forms/react';

function Items() {
  const items = useList(order, 'items');

  return (
    <>
      {items.rowIds.map(row => (
        <Item key={row} row={row} onRemove={() => items.remove(row)} />
      ))}
      <button type="button" onClick={() => items.append()}>
        Add item
      </button>
    </>
  );
}

function Item({ row, onRemove }: { row: string; onRemove: () => void }) {
  const title = useListField(order, 'items', row, 'title');

  return (
    <div>
      <input
        value={title.value}
        onChange={event => title.change(event.target.value)}
        onBlur={title.blur}
      />
      <button type="button" onClick={onRemove}>×</button>
    </div>
  );
}
```

To load saved data, pass it to `reset`: the form stays pristine. A later
`reset()` without arguments returns to this data, rows included; to clear the
form completely, pass empty values: `reset({ values: {} })`.

```ts
order.reset({
  values: { customer: 'Ann' },
  lists: { items: [{ title: 'Tea', qty: 2 }] },
});
```

## Groups

Fields that belong together — an address, a passport — are a nested object
in the values. Mark it with `group` in `initial`; every field of the group
is addressed by its path:

```ts
import { form, group, required } from '@effector-tools/forms';

const order = form({
  name: 'order',
  initial: {
    customer: '',
    address: group({ city: '', zip: '' }),
  },
  validate: {
    'address.city': required('Enter a city'),
    // a rule reads the whole form, nested as well
    'address.zip': (value, values) =>
      values.address.city === 'Moscow' && value.length !== 6
        ? 'Six digits'
        : null,
  },
});

order.change({ field: 'address.zip', value: '101000' });
order.submitted; // values: { customer, address: { city, zip } }
```

```tsx
const city = useField(order, 'address.city');
```

- A path is checked by types: `'address.street'` is an error, and the value
  has the type of that field.
- Every field of a group has its own error, `touched`, `dirty`, rules —
  ordinary and asynchronous — and its own subscription in React.
- Groups nest to any depth: `'address.geo.lat'`.
- An issue of the schema of the form with the path `['address', 'city']`
  goes to that field.
- `reset` takes nested values, also a part of a group:
  `reset({ values: { address: { zip: '101000' } } })`.
- An object that is not marked stays one value of one field — a date range,
  coordinates.

Rows of a list have groups in the same way — in `initial` of the list — and
their fields are addressed by path too:

```ts
const order = form({
  name: 'order',
  initial: {},
  lists: {
    passengers: {
      initial: { name: '', document: group({ type: 'passport', number: '' }) },
      validate: { 'document.number': required('Enter the number') },
    },
  },
});

order.lists.passengers.change({ row, field: 'document.number', value: '42' });
```

```tsx
const number = useListField(order, 'passengers', row, 'document.number');
```

### Variants

A group whose set of fields depends on one of them — a document with
different fields for every type — is declared with `variants`. The first
argument names the switch, the second lists the fields of every variant:

```ts
import { form, required, variants } from '@effector-tools/forms';

const order = form({
  name: 'order',
  initial: {},
  lists: {
    passengers: {
      initial: {
        name: '',
        document: variants('type', {
          passport: { number: '' },
          foreign: { number: '', citizenship: null as string | null },
        }),
      },
      validate: {
        'document.number': required('Enter the number'),
        // runs only while the document is foreign
        'document.citizenship': required('Choose a citizenship'),
      },
    },
  },
});

// another type: the document starts over with the fields of that type
order.lists.passengers.change({ row, field: 'document.type', value: 'foreign' });
```

- Changing the switch starts the group over: the fields of the previous
  variant go away with their errors, the fields of the new one get their
  initial values.
- The rules of a field that the current variant does not have are not run,
  and such a field cannot be written or given an error.
- The values hold the current variant only, and their type is a union told
  apart by the switch: `{ type: 'passport'; number } | { type: 'foreign';
  number; citizenship }`.
- `reset` and `append` take any variant; the fields that are not given get
  the initial values of that variant.
- The initial variant is the first one; the third argument of `variants`
  names another.

The values are nested on the way out: in `submitted`, `getValues` and
`useFormValues`. The state of the form keeps fields by path —
`state.values['address.city']`, `state.errors['address.city']`.

### Parts of a group

The rules of a group — "without a mark about the service there is no date of
its start" — can be described apart from the form, as a
[part](./keyed-models#parts), and tested without it:

```ts
import { part } from '@effector-tools/models';

const address = part({
  defaults: { city: '', zip: '' },
  events: {
    cityChanged: (address, city: string) =>
      address.city === city ? address : { city, zip: '' },
  },
});

const order = form({
  name: 'order',
  initial: { customer: '', address: group(address) },
});

order.parts.address.events.cityChanged({ payload: 'Lisbon' });
```

`group(part)` takes the fields from `defaults` of the part, and its nested
parts become nested groups. The reducer gets the value of the group; all
the fields it changed are written at once, so the rules never see one
without the other. A group of a row is addressed by the row:
`order.lists.passengers.parts.document.events.notServedChanged({ row, payload })`.

For a group with [variants](#variants) the part is the third argument —
`variants('type', cases, { part: document })` — and its reducer gets the
value of the current variant.

## Several instances

A form description can have many independent instances: an edit form for
every card, a form in every open dialog. Every unit and every hook takes an
optional `id`; without it they work with the instance `'default'`.

```ts
// One form per edited card: the id of the card is the id of the instance.
order.reset({ id: cardId, values: { customer: card.customer } });
order.change({ id: cardId, field: 'customer', value: 'Ann' });
order.submit({ id: cardId });

order.submitted; // Event<{ id: string; values }>
order.model.delete(cardId); // forget the instance
```

```tsx
const customer = useField(order, 'customer', cardId);
```

An instance appears on the first write and needs no creation. `form.model`
is an ordinary [model](./keyed-models): its state is serialized and hydrated
like any other.

## Tests

The form is tested without React: fire events in a scope, read the state.

```ts
import { allSettled, fork } from 'effector';

test('an invalid form is not sent', async () => {
  const sent: unknown[] = [];
  const scope = fork({
    handlers: [[placeOrderFx, (values: unknown) => sent.push(values)]],
  });

  await allSettled(order.submit, { scope, params: {} });

  const state = scope.getState(order.model.$instances).default;

  expect(state?.errors).toEqual({ customer: 'Enter a name' });
  expect(sent).toEqual([]);
});
```

`allSettled` requires `params` for the events without a payload — pass `{}`.

## Example

[`apps/form`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/form)
— the order form from the top of this page: rules, rows, an error from the
server, tests. It runs on the [examples page](./forms-examples).

[`apps/tickets`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/tickets)
— passengers of an order: rows as cards with `useListRow`, a document as a
group with `variants`.
