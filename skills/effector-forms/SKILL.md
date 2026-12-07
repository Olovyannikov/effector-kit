---
name: effector-forms
description: Use when writing, reviewing or refactoring forms built with @effector-tools/forms — forms for Effector on top of @effector-tools/models. Covers describing a form (form, initial, validate, lists, schema, validateOn), validation with rule functions and Standard Schema (zod, valibot, arktype), submitting through an effect, server errors (setErrors), lists of rows, several instances of one form, the React hooks (useForm, useField, useList, useListField, useFormValues) and tests with fork/allSettled.
---

# @effector-tools/forms

Forms for [Effector](https://effector.dev) on top of
`@effector-tools/models`. A form is a collection: the state of a form
is one immutable object, every action is a pure reducer, ordinary rules are
synchronous, and server checks go into `validateAsync`.

Full reference for agents: <https://olovyannikov.github.io/effector-kit/llms-full.txt>

```bash
pnpm add @effector-tools/forms @effector-tools/models effector
pnpm add effector-react react   # for the React hooks
```

Entry points: `@effector-tools/forms` (core),
`@effector-tools/forms/react` (hooks), and the same hooks from
`@effector-tools/forms/solid` and `@effector-tools/forms/vue`
(experimental).

## Rules

1. **Describe a form once, at module level.** Never inside a component, a
   hook or an effect handler. Nothing has to be created or mounted: the state
   appears with the first write.
2. **`name` is unique per form.** The state is stored and serialized under it.
3. **Rules are pure and synchronous.** A rule returns an error message, or
   nothing when the value is fine. No requests, no reading of stores.
4. **A check that needs a server is an asynchronous rule**: `validateAsync:
   { email: value => checkEmailFx(value) }`. It returns a promise with an
   error message, starts after the ordinary rules passed, and `submit` waits
   for it. Do not write an effect plus `setErrors` for this by hand.
5. **Sending is an ordinary effect** started by `submitted`. Do not call an
   API from a component and do not check validity by hand before sending:
   `submitted` fires only for a valid form.
6. **One field is one `useField`.** Do not read the whole form with
   `useFormValues` to render inputs — every keystroke would rerender all of
   them.
7. **Do not copy form values into `useState` or another store.** The form is
   the source of truth; derive from `form.model.$instances` if needed.
8. **Do not write to `form.model` directly** (`update`, `create`): such a
   write bypasses validation. Forget an instance with `form.delete(id)`.
9. **A list name must differ from the field names**: `form(...)` throws
   otherwise.
10. **Row ids come from the form** (`r1`, `r2`, …). Use them as React keys;
    do not invent your own and do not use indexes.

## A form

```ts
import { form, required, type ValuesOf } from '@effector-tools/forms';
import { createEffect, sample } from 'effector';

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
  lists: {
    items: {
      initial: { title: '', qty: 1 },
      validate: { title: required('Name the item') },
    },
  },
  validateOn: 'blur',
});

export type OrderValues = ValuesOf<typeof order>;
// { customer, email, comment, items: { title, qty }[] }

export const placeOrderFx = createEffect(async (values: OrderValues) => {
  /* ... */
});

sample({
  clock: order.submitted,
  fn: ({ values }) => values,
  target: placeOrderFx,
});
```

| Unit                                         | Payload                   | Behaviour                                                                                                                     |
| -------------------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `change`                                     | `{ field, value }`        | sets the value                                                                                                                |
| `blur`                                       | `{ field }`               | marks the field as touched                                                                                                    |
| `setErrors`                                  | `{ errors }`              | sets errors, `null` clears one set this way; stays until the field changes or the whole form is checked                       |
| `validate`                                   | —                         | checks the whole form without touching `touched`                                                                              |
| `reset`                                      | `{ values?, lists? }`     | with arguments — loads new initial values; without — returns to the ones loaded last; `reset({ values: {} })` clears the form |
| `submit`                                     | —                         | marks everything as touched and checks the form                                                                               |
| `submitted`                                  | `{ id, values, output }`  | fact: the form was submitted and is valid                                                                                     |
| `rejected`                                   | `{ id, state }`           | fact: the form was submitted with errors                                                                                      |
| `lists.<name>.append`                        | `{ values? }`             | adds a row                                                                                                                    |
| `lists.<name>.remove` / `move`               | `{ row }` / `{ row, to }` |                                                                                                                               |
| `lists.<name>.change` / `blur` / `setErrors` | `{ row, field, ... }`     | the same as for fields, for one row                                                                                           |

Every payload takes an optional `id` — the instance of the form. Without it
the instance `'default'` is used.

Pure helpers over a state: `form.getValues(state)`, `form.isValid(state)`,
`form.isDirty(state)`; `form.initialState` is the state before any write.

## Validation

- A field takes one rule or a list; the first broken one wins.
- A field rule is `(value, values)`; a row rule is `(value, row, form)`.
- Any [Standard Schema](https://standardschema.dev) is a rule:
  `nick: z.string().min(3)`.
- `validateOn` — when a field is checked for the first time: `'submit'`
  (default), `'blur'`, `'change'`. After that it is rechecked on every change
  of the form, so rules that read other fields do not lag.
- `schema` — a schema of the whole form. An issue goes to the closest known
  place by its path: a field, a row field, the list (`useList().error`) or
  the form (`useForm().error`).
- The form keeps the values as entered. `submitted` carries `values` and
  `output` — the result of `schema` of the form (trimmed strings, coerced
  numbers, defaults); take `output` for sending. `OutputOf<typeof form>` is
  its type. A schema used as a rule of one field only checks. Async schemas
  are not supported.

```ts
const signup = form({
  name: 'signup',
  initial: { password: '', repeat: '' },
  validate: {
    repeat: (value, values) =>
      value === values.password ? null : 'Passwords differ',
  },
});
```

## Server errors and loading data

```ts
// An error only the server can find goes into the field.
sample({
  clock: placeOrderFx.failData,
  fn: error => ({ errors: { email: error.message } }),
  target: order.setErrors,
});

// Saved data becomes the new initial values: the form stays pristine.
sample({
  clock: loadOrderFx.doneData,
  fn: saved => ({
    values: { customer: saved.customer, email: saved.email },
    lists: { items: saved.items },
  }),
  target: order.reset,
});

// Clear the form after a successful send.
sample({
  clock: placeOrderFx.done,
  fn: () => ({ values: {} }),
  target: order.reset,
});
```

## React

```tsx
import {
  useField,
  useForm,
  useList,
  useListField,
} from '@effector-tools/forms/react';

function EmailField() {
  const { value, error, change, blur } = useField(order, 'email');

  return (
    <label>
      Email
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

function ItemRow({ row }: { row: string }) {
  const title = useListField(order, 'items', row, 'title');

  return (
    <input
      value={title.value}
      onChange={event => title.change(event.target.value)}
      onBlur={title.blur}
    />
  );
}

function OrderForm() {
  const { onSubmit, isDirty, reset, error } = useForm(order);
  const items = useList(order, 'items');

  return (
    <form noValidate onSubmit={onSubmit}>
      <EmailField />
      {items.rowIds.map(row => (
        <ItemRow key={row} row={row} />
      ))}
      <button type="button" onClick={() => items.append()}>
        Add item
      </button>
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={!isDirty} onClick={() => reset()}>
        Reset
      </button>
      <button type="submit">Place order</button>
    </form>
  );
}
```

| Hook                                        | Returns                                                                                                                 | Rerenders when                       |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `useField(form, field, id?)`                | `value`, `error`, `touched`, `dirty`, `validating`, `change`, `blur`                                                    | this field changes                   |
| `useForm(form, id?)`                        | `isValid`, `isDirty`, `isValidating`, `isSubmitting`, `submitCount`, `error`, `submit`, `reset`, `validate`, `onSubmit` | one of the flags changes             |
| `useList(form, list, id?)`                  | `rowIds`, `error`, `append`, `remove`, `move`                                                                           | the set or the order of rows changes |
| `useListField(form, list, row, field, id?)` | the same as `useField`                                                                                                  | this field of this row changes       |
| `useListRow(form, list, row, id?)`          | `exists`, `values`, `errors`, `touched`, `change` of one row                                                            | this row changes                     |
| `useFormValues(form, id?)`                  | all the values                                                                                                          | any value changes                    |

Put `noValidate` on `<form>`: the browser's own validation would compete with
the form's.

## Several instances

One description, many independent forms — an edit form per card, a form per
open dialog. Pass `id` to every unit and hook; without it they work with the
instance `DEFAULT_FORM_ID`.

```ts
order.reset({ id: cardId, values: { customer: card.customer } });
order.submit({ id: cardId });
order.delete(cardId); // forget the instance; order.$ids lists the instances
```

```tsx
const customer = useField(order, 'customer', cardId);
```

## Tests

```ts
import { allSettled, fork } from 'effector';

test('an invalid form is not sent', async () => {
  const sent: unknown[] = [];
  const scope = fork({
    handlers: [[placeOrderFx, (values: unknown) => sent.push(values)]],
  });

  // Events without a payload need `params: {}` in allSettled.
  await allSettled(order.submit, { scope, params: {} });

  const state =
    scope.getState(order.model.$instances).default ?? order.initialState;

  expect(state.errors).toEqual({
    customer: 'Enter a name',
    email: 'Enter an email',
  });
  expect(sent).toEqual([]);
});
```

## Common mistakes

| Mistake                                                                                 | Do instead                                                                                                |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `form(...)` inside a component                                                          | declare at module level                                                                                   |
| a request inside a rule                                                                 | `validateAsync`                                                                                           |
| `if (isValid) api.send(values)` in a click handler                                      | `submit()` and a `sample` from `submitted` to an effect                                                   |
| `useFormValues` to render inputs                                                        | `useField` per input                                                                                      |
| `useState` for a field value                                                            | `useField`                                                                                                |
| index as the key of a row                                                               | the row id from `useList().rowIds`                                                                        |
| `change` to load saved data                                                             | `reset({ values, lists })` — the form stays pristine                                                      |
| `allSettled(order.submit, { scope })`                                                   | `allSettled(order.submit, { scope, params: {} })`                                                         |
| reading `state` of an instance that was never written                                   | fall back to `form.initialState`                                                                          |
| flat names like `addressCity` to imitate nesting, or a whole object as one field        | `address: group({ city: '' })` and the path `'address.city'`                                              |
| reading `state.values.address.city`                                                     | the state is flat: `state.values['address.city']`; nested values come from `getValues` and `submitted`    |
| one group with the fields of every type and rules wrapped in conditions                 | `variants('type', { passport: {…}, foreign: {…} })`: rules of absent fields are not run, switching resets |
| converting entered strings by hand in the `fn` of a `sample` when the form has a schema | let the schema do it and take `output` from `submitted`                                                   |
| disabling the submit button by `isValid` alone when the form has asynchronous rules     | `isValid && !isValidating`                                                                                |
