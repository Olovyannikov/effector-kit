# @effector-tools/forms

Forms for [Effector](https://effector.dev) on top of
[`@effector-tools/models`](https://www.npmjs.com/package/@effector-tools/models).
A form is a collection: its state is one immutable object, every action is a
pure reducer, ordinary rules are synchronous, and server checks go into
`validateAsync`.

Documentation: <https://olovyannikov.github.io/effector-kit/guide/forms>

## Install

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

## Quick look

```ts
import { form, required } from '@effector-tools/forms';
import { sample } from 'effector';

export const order = form({
  name: 'order',
  initial: { customer: '', email: '' },
  validate: {
    customer: required('Enter a name'),
    email: value => (value.includes('@') ? null : 'This is not an email'),
  },
  lists: {
    items: {
      initial: { title: '', qty: 1 },
      validate: { title: required('Name the item') },
    },
  },
  validateOn: 'blur',
});

// Fires only when the form is valid.
sample({
  clock: order.submitted,
  fn: ({ values }) => values, // { customer, email, items: [{ title, qty }] }
  target: placeOrderFx,
});
```

```tsx
import { useField, useForm, useList } from '@effector-tools/forms/react';

function CustomerField() {
  // Rerenders only when this field changes.
  const { value, error, change, blur } = useField(order, 'customer');

  return (
    <label>
      Name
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
  const { onSubmit } = useForm(order);
  const items = useList(order, 'items');

  return (
    <form noValidate onSubmit={onSubmit}>
      <CustomerField />
      {items.rowIds.map(row => (
        <ItemRow key={row} row={row} />
      ))}
      <button type="button" onClick={() => items.append()}>
        Add item
      </button>
      <button type="submit">Place order</button>
    </form>
  );
}
```

## What is inside

- **Units**: `change`, `patch`, `blur`, `setErrors`, `validate`, `reset`, `submit`;
  facts `submitted` and `rejected`
- **Validation**: rule functions, `required`, and any
  [Standard Schema](https://standardschema.dev) (zod 4, valibot, arktype) as a
  rule of a field or a schema of the whole form
- **`validateOn`**: `'submit'` (default), `'blur'` or `'change'`
- **Lists** of rows with their own fields and rules
- **Several instances** of one form, addressed by `id`; without an `id` units
  and hooks work with the instance `DEFAULT_FORM_ID`
- **React**: `useForm`, `useField`, `useList`, `useListField`,
  `useListRow`, `useFormValues`
- **Solid**: the same hooks from `@effector-tools/forms/solid` (experimental)
- **Vue**: the same hooks from `@effector-tools/forms/vue` (experimental)
- **Scope support**: the state is serialized and hydrated like any store

Asynchronous rules go into `validateAsync`: a rule returns a promise with an
error message, starts after the ordinary rules passed, and `submit` waits
for it.

A schema of the whole form may transform the values: `submitted` carries
`values` as entered and `output`, the result of the schema.

A group whose fields depend on a type is `variants('type', { passport: {…},
foreign: {…} })`: switching the type starts the group over.

Nested fields are a `group` in `initial`: `address: group({ city: '', zip:
'' })`, addressed by path — `useField(order, 'address.city')`.

## AI agents

An [agent skill](https://github.com/Olovyannikov/effector-kit/tree/main/skills/effector-forms)
and [`llms-full.txt`](https://olovyannikov.github.io/effector-kit/llms-full.txt)
teach coding agents the rules of the library. See
[Working with AI agents](https://olovyannikov.github.io/effector-kit/guide/agents).
