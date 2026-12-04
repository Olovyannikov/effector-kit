# API reference: forms

Every export of `@effector-tools/forms`, one by one: the signature, the
parameters, the result and the edge cases. For an introduction read the
[overview](./forms) first; this page is for looking things up.

| Entry point | Exports |
| --- | --- |
| `@effector-tools/forms` | [`form`](#form), [`group`](#group), [`variants`](#variants), [`required`](#required), [`DEFAULT_FORM_ID`](#default-form-id) |
| `@effector-tools/forms/react` | [`useForm`](#useform), [`useField`](#usefield), [`useList`](#uselist), [`useListField`](#uselistfield), [`useListRow`](#uselistrow), [`useFormValues`](#useformvalues) |

## form {#form}

```ts
function form<V extends object, L = {}>(config: FormConfig<V, L>): Form<V, L>;
```

Describes a form: its fields, its lists of rows and its rules. `V` is the
type of the fields and is inferred from `initial`; `L` maps the name of a
list to the values of one row and is inferred from `lists`.

```ts
const order = form({
  name: 'order',
  initial: { customer: '', email: '' },
  validate: { customer: required('Enter a name') },
  lists: {
    items: {
      initial: { title: '', qty: 1 },
      validate: { title: required('Name the item') },
    },
  },
  validateOn: 'blur',
});
```

### Config

| Option | Type | Description |
| --- | --- | --- |
| `name` | `string` | required and unique: the sid of the state is `effector-models:form:<name>` |
| `initial` | `V` | the initial values of the fields. A nested object marked with [`group`](#group) is a group of fields |
| `validate` | `Rules<V, FormValues<V, L>>` | rules by field: one [rule](#rules) or a list of them |
| `validateAsync` | `AsyncRules<V, FormValues<V, L>>` | [asynchronous rules](#async-rules) by field: one per field |
| `lists` | `{ [name]: { initial, validate?, validateAsync? } }` | lists of rows: the values of a new row and the rules of its fields. The name of a list must differ from the names of the fields |
| `schema` | `StandardSchema` | a schema for the whole form; its issues are distributed by path, its result comes in `submitted` as `output` |
| `validateOn` | `'submit' \| 'blur' \| 'change'` | when a field is checked for the first time. Default: `'submit'` |

After its first check a field is rechecked on every change of the form.

### Units

Every unit takes an optional `id` — the id of the form instance. Without it
the unit works with the instance [`DEFAULT_FORM_ID`](#default-form-id). An
instance appears on the first write and needs no creation.

| Unit | Payload | Behaviour |
| --- | --- | --- |
| `change` | `{ field, value, id? }` | sets the value of a field. A manual error of this field is dropped |
| `patch` | `{ values, id? }` | sets several fields in one write: `values` is an object by the paths of the fields, `undefined` leaves a field as it is. The rules see all the new values at once; the switch of a [`variants`](#variants) group is written first, so the fields of the new variant can come in the same write |
| `blur` | `{ field, id? }` | marks the field as touched |
| `setErrors` | `{ errors, id? }` | sets errors by field; `null` clears one. Such an error stays until the value of the field changes or the whole form is checked |
| `validate` | `{ id? }` or nothing | checks the whole form; does not change `touched` or `submitCount` |
| `reset` | `{ values?, lists?, id? }` or nothing | with `values` or `lists` — loads new initial values, the form stays pristine. Without them — returns to the values loaded last. `reset({ values: {} })` returns to `initial` from the config. Errors, `touched` and `submitCount` are cleared |
| `submit` | `{ id? }` or nothing | marks everything as touched, checks the whole form and increments `submitCount`; then `submitted` or `rejected` fires — at once, or after the asynchronous checks the form waits for |

| Fact | Payload | Fires when |
| --- | --- | --- |
| `submitted` | `{ id, values, output }` | the form was submitted and is valid. `values` are the fields together with the rows of the lists as arrays, as they were entered. `output` is what `schema` of the form turned them into; without a schema it is `values` |
| `rejected` | `{ id, state }` | the form was submitted with errors |

Both facts fire for every submit: two forms submitted in one tick give two
facts.

### Lists

`form.lists.<name>` holds the units of one list. A row is addressed by its
id — `r1`, `r2`, … — which is given by the form and never reused.

| Unit | Payload | Behaviour |
| --- | --- | --- |
| `append` | `{ values?, count?, id? }` or nothing | adds a row to the end; `values` are merged into `initial` of the list. `count` adds several equal rows at once |
| `remove` | `{ row, id? }` | removes the row; `row` may be an array of rows |
| `move` | `{ row, to, id? }` | moves the row to the position `to` |
| `change` | `{ row, field, value, id? }` | sets the value of a field of the row |
| `patch` | `{ row, values, id? }` | sets several fields of the row in one write |
| `blur` | `{ row, field, id? }` | marks the field of the row as touched |
| `setErrors` | `{ row, errors, id? }` | sets or clears (`null`) errors of the fields of the row |
| `parts.<group>.events.<name>` | `{ row, payload, id? }` | an event of the [part](#group) of a group of the row |
| `initial` | — | not a unit: the values of a new row from the config, by the paths of the fields |

### State

The state of every instance lives in `form.model` — an ordinary
[model](./api#model) with the name `form:<name>`. Read it from
`form.model.$instances`; an instance nobody wrote to yet is absent, and
`form.initialState` stands for it.

```ts
const $order = order.model.$instances.map(
  instances => instances[DEFAULT_FORM_ID] ?? order.initialState,
);

const $canSubmit = $order.map(order.isValid);
const $values = $order.map(order.getValues);
```

| Property | Type | Description |
| --- | --- | --- |
| `name` | `string` | the name from the config |
| `model` | `Model<FormState<V, L>, {}>` | the model with the instances of the form. `model.delete(id)` forgets an instance. Do not write into it directly: such a write bypasses validation |
| `initialState` | `FormState<V, L>` | the state of an instance nobody wrote to yet |
| `getValues` | `(state) => FormValues<V, L>` | all the values: the fields and the rows of the lists as arrays |
| `isValid` | `(state) => boolean` | no errors: of fields, of rows, of lists and of the form |
| `isDirty` | `(state) => boolean` | a value differs from the initial one, or the set or the order of rows changed |
| `isValidating` | `(state) => boolean` | at least one asynchronous check is in flight |

`FormState` — the state of one instance:

| Field | Type | Description |
| --- | --- | --- |
| `values` | `FieldsOf<V>` | the current values of the fields. The fields of a [group](#group) are stored by path: `values['address.city']` |
| `initial` | `FieldsOf<V>` | the values `isDirty` compares with |
| `errors` | `{ [field]?: string }` | a field without an error has no key |
| `touched` | `{ [field]?: true }` | the fields the user touched |
| `checked` | `{ [field]?: true }` | the fields that were already checked |
| `manual` | `{ [field]?: true }` | the fields whose error was set by `setErrors` |
| `async` | `{ [field]?: { value, pending, error } }` | asynchronous checks: the value a check was started for, whether it is in flight, and its result |
| `lists` | `{ [name]: ListState<Row> }` | the lists of rows |
| `submitCount` | `number` | how many times the form was submitted |
| `formError` | `string \| undefined` | an issue of the schema that belongs neither to a field nor to a list |
| `awaiting` | `boolean` | the form was submitted, passed the ordinary rules and waits for asynchronous checks |

`ListState` — the state of one list:

| Field | Type | Description |
| --- | --- | --- |
| `ids` | `string[]` | the ids of the rows in display order |
| `rows` | `Record<string, FieldsState<Row>>` | the rows: `values`, `initial`, `errors`, `touched`, `checked`, `manual`, `async`, as in the form |
| `error` | `string \| undefined` | the error of the list itself from the schema of the form |
| `nextId` | `number` | the counter for the ids of new rows; `reset` does not reset it |
| `initialIds`, `initialRows` | `string[]`, `Record<string, Row>` | the rows as of the last `reset`: `isDirty` compares with them, `reset()` returns to them |

## Rules {#rules}

A rule is a function or a schema.

```ts
type Validator<Value, All, Root = All> = (
  value: Value,
  values: All,
  form: Root,
) => string | null | undefined | false;

type Rule<Value, All, Root = All> = Validator<Value, All, Root> | StandardSchema;
```

| Argument | For a field of the form | For a field of a row |
| --- | --- | --- |
| `value` | the value of the field | the value of the field |
| `values` | all the values of the form | the values of the row |
| `form` | the same as `values` | all the values of the form |

- A function returns the text of an error; `null`, `undefined`, `false` or
  an empty string mean "no error".
- A field takes one rule or a list; the first broken one wins.
- A rule that throws does not break the form: the message of the exception
  becomes the error.
- Any object with the property `~standard` is treated as a
  [Standard Schema](https://standardschema.dev): zod 4, valibot, arktype. Its
  first issue becomes the error. The form keeps the values as they were
  entered; the result of the schema of the whole form comes in `submitted`
  as `output`. Asynchronous schemas are not supported and give an error
  saying so.

The issues of `schema` of the whole form are distributed by path:

| Path of the issue | Where the error goes |
| --- | --- |
| `['customer']`, `['tags', 0]` | the field `customer`, `tags` |
| `['items', 0, 'title']` | the field of the row |
| `['items']` | the list: `ListState.error` |
| no path, or an unknown one | the form: `FormState.formError` |

## Asynchronous rules {#async-rules}

```ts
type AsyncValidator<Value, All, Root = All> = (
  value: Value,
  values: All,
  form: Root,
) => Promise<string | null | undefined | false | void>;
```

The arguments are the same as for an ordinary rule. One rule per field, in
`validateAsync` of the form or of a list.

- A rule starts when the field was already checked (see `validateOn`), has
  no error and has no result for its current value.
- The result is kept in `async[field]` together with the value. A change of
  the field drops it; an answer for another value is ignored.
- A resolved string is the error; anything else means "no error". A
  rejected promise becomes the error with the message of the exception.
- Ordinary rules and the schema go first: their error hides the result of
  an asynchronous check.
- `submit` of a form that passed the ordinary rules waits for the checks
  that are missing or in flight. A change of the form while it waits cancels
  the submit: neither `submitted` nor `rejected` fires.
- Requests are not debounced or cancelled.

## required {#required}

```ts
function required(message?: string): Validator<unknown, unknown, unknown>;
```

A ready rule: the value must be filled in. Empty values are `undefined`,
`null`, `false`, a string of whitespace and an empty array. The default
message is `'Required'`.

## group {#group}

```ts
function group<Fields extends object>(fields: Fields): Group<Fields>;
function group(part: Part): PartGroup<Part>;
```

Marks a nested object in `initial` as a group of fields. A field of a group
is named by its path — `'address.city'` — in `validate`, `validateAsync`,
`change`, `blur`, `setErrors` and `useField`.

```ts
const order = form({
  name: 'order',
  initial: { customer: '', address: group({ city: '', zip: '' }) },
  validate: { 'address.city': required('Enter a city') },
});
```

- Groups nest to any depth; a path is checked by types.
- The values are nested where the form gives them out — `submitted`,
  `getValues`, `useFormValues`, the second argument of a rule — and in what
  `reset` takes. The state keeps fields flat, by path.
- An issue of `schema` goes to the field named by the longest beginning of
  its path: `['address', 'city']` to `'address.city'`.
- An object without the mark is one value of one field.
- The name of a list must differ from the names of groups, as from the
  names of fields.
- `group(part)` builds a group from a [part](./api#part): the fields are
  its `defaults`, its nested parts are nested groups, and its events appear
  in `form.parts.<group>.events` — `{ payload, id? }` — and, for a group of
  a row, in `form.lists.<name>.parts.<group>.events` — `{ row, payload, id? }`.
  The reducer gets the value of the group; the fields it changed are written
  in one write and checked like a `patch`. Nested groups are under `parts`
  of their group.
- Rows of a list have groups too: mark them in `initial` of the list. The
  fields of a row are named by path in the units of the list and in
  `useListField`, and the second argument of a rule of a row is the nested
  row.

## variants {#variants}

```ts
function variants<Key extends string, Cases>(
  key: Key,
  cases: Cases,
  initial?: keyof Cases | { initial?: keyof Cases; part: Part },
): Variants<Key, Cases>;
```

A [group](#group) whose set of fields depends on the value of one of them,
the switch `key`. `cases` maps a value of the switch to the fields of that
variant with their initial values.

```ts
document: variants('type', {
  passport: { number: '' },
  foreign: { number: '', citizenship: null as string | null },
});
```

- Fields are named by path, as in a group: `'document.type'`,
  `'document.citizenship'`. The names are the fields of all the variants.
- Writing the switch starts the group over: the fields of the previous
  variant are removed with their errors and marks, the fields of the new one
  get their initial values. A value that is not a variant is ignored.
- A field that the current variant does not have is absent from the state:
  its rules — ordinary and asynchronous — are not run, `change` and
  `setErrors` for it do nothing, and `useField` reads `undefined`.
- If the group was already checked, the fields of the new variant are
  checked at once: switching does not hide errors until the next edit.
- The values hold the current variant only; their type is a union of the
  variants, each with its value of the switch.
- `reset` and `append` take any variant and fill in what is not given from
  its initial values.
- The initial variant is the first key of `cases`, or `initial`.
- `{ part }` gives the group its logic, as `group(part)` does: the state of
  the part is the union of the variants, and its reducer gets the current
  one.
- Variants cannot contain groups.

## DEFAULT_FORM_ID {#default-form-id}

```ts
const DEFAULT_FORM_ID = 'default';
```

The id of the instance that units and hooks use when no `id` is passed.

## React

Import from `@effector-tools/forms/react`. Every hook takes an optional
last argument `id` — the id of the form instance.

### useForm {#useform}

```ts
function useForm(form, id?): FormView;
```

The state of the form as a whole and its actions. Rerenders only when
`isValid`, `isDirty`, `isValidating`, `isSubmitting`, `submitCount` or
`error` changes — not on every keystroke.

| Field | Type | Description |
| --- | --- | --- |
| `id` | `string` | the id of the instance |
| `isValid` | `boolean` | there are no errors |
| `isDirty` | `boolean` | the form differs from its initial state |
| `submitCount` | `number` | how many times the form was submitted |
| `error` | `string \| undefined` | the error of the whole form |
| `isValidating` | `boolean` | at least one asynchronous check is in flight |
| `isSubmitting` | `boolean` | the form was submitted and waits for asynchronous checks |
| `submit` | `() => void` | submits the form |
| `validate` | `() => void` | checks the whole form |
| `reset` | `(params?: { values?, lists? }) => void` | as `form.reset` |
| `onSubmit` | `(event?) => void` | for `<form onSubmit>`: calls `preventDefault` and submits |

### useField {#usefield}

```ts
function useField(form, field, id?): FieldView<Value>;
```

One field of the form. Rerenders only when this field changes.

| Field | Type | Description |
| --- | --- | --- |
| `value` | `Value` | the current value |
| `error` | `string \| undefined` | the error of the field |
| `touched` | `boolean` | the user touched the field |
| `dirty` | `boolean` | the value differs from the initial one |
| `validating` | `boolean` | an asynchronous check of this field is in flight |
| `change` | `(value: Value) => void` | sets the value |
| `blur` | `() => void` | marks the field as touched |

### useList {#uselist}

```ts
function useList(form, list, id?): ListView<Row>;
```

A list of rows. Rerenders only when the set or the order of rows changes.

| Field | Type | Description |
| --- | --- | --- |
| `rowIds` | `string[]` | the ids of the rows in display order; safe as React keys |
| `error` | `string \| undefined` | the error of the list itself |
| `append` | `(values?: Partial<Row>) => void` | adds a row to the end |
| `remove` | `(row: string) => void` | removes the row |
| `move` | `(row: string, to: number) => void` | moves the row to the position `to` |

### useListField {#uselistfield}

```ts
function useListField(form, list, row, field, id?): FieldView<Value>;
```

One field of one row. Returns the same as [`useField`](#usefield) and
rerenders only when this field of this row changes.

### useListRow {#uselistrow}

```ts
function useListRow(form, list, row, id?): RowView<Row>;
```

A whole row in one hook — for a card that shows every field of the row.
Rerenders when this row changes; the other rows do not touch it.

| Field | Type | Description |
| --- | --- | --- |
| `exists` | `boolean` | the row exists; after a removal the hook reads an empty row |
| `values` | `FieldsOf<Row>` | the values by the paths of the fields: `values['document.type']` |
| `errors` | `{ [field]?: string }` | the errors by the paths of the fields |
| `touched` | `{ [field]?: true }` | the fields the user touched |
| `change` | `(field, value) => void` | sets the value of a field; the field and the type of the value are checked |
| `blur` | `(field) => void` | marks a field as touched |

### useFormValues {#useformvalues}

```ts
function useFormValues(form, id?): FormValues<V, L>;
```

All the values of the form — for a preview or for debugging. Rerenders when
any value changes.

## Solid

Import from `@effector-tools/forms/solid`. The hooks work with the scope
from `Provider` of `effector-solid` (Solid 1.x). The set of hooks, their
arguments and the fields of the results are the same as [in React](#react);
the differences:

| | React | Solid |
| --- | --- | --- |
| `id` of the form, `row` | a value | a value or a function that reads it |
| `useForm`, `useField`, `useList`, `useListField`, `useListRow` | an object, new when something changed | one object; its properties are tracked when read, like `props` |
| `useFormValues` | the values | an accessor |
| actions | bound to the id and the row of the render | read them at the moment of the call |

## Vue

Import from `@effector-tools/forms/vue`. The hooks work with the scope
given to `EffectorScopePlugin` of `effector-vue/composition` (Vue 3.4 and
later). The set of hooks, their arguments and the fields of the results are
the same as [in React](#react); the differences:

| | React | Vue |
| --- | --- | --- |
| `id` of the form, `row` | a value | a value, a ref or a getter |
| `useForm`, `useField`, `useList`, `useListField`, `useListRow` | an object, new when something changed | one plain object; its properties are tracked when read |
| `useFormValues` | the values | a `ComputedRef` |
| actions | bound to the id and the row of the render | read them at the moment of the call |

## Types

| Type | Description |
| --- | --- |
| `Form<V, L, Output>` | the result of `form` |
| `FormConfig<V, L, Output>` | the argument of `form` |
| `ListConfig<Row, Root>` | the description of one list: `{ initial, validate? }` |
| `FormList<Row>` | the units of one list: `form.lists.<name>` |
| `GroupParts<V, Where>` | the events of the parts by groups: `form.parts`, `form.lists.<name>.parts` |
| `PartGroup<Part>` | a group built by `group(part)` |
| `VariantValues<Key, Cases>` | the value of a group with variants: the union a part of such a group works with |
| `FormState<V, L>` | the state of one form instance |
| `FieldsState<V>` | the state of a set of fields: of the form or of one row |
| `ListState<Row>` | the state of one list |
| `FormValues<V, L>` | the fields together with the rows of the lists as arrays |
| `ValuesOf<F>` | the values of a form by its description: `ValuesOf<typeof order>` |
| `OutputOf<F>` | what the form submits as `output`: the result of its schema, or its values when there is no schema |
| `ListsShape<L>` | the constraint on lists: the name of a list → the values of a row |
| `ValidateOn` | `'submit' \| 'blur' \| 'change'` |
| `Validator<Value, All, Root>` | a rule as a function |
| `Rule<Value, All, Root>` | a function or a schema |
| `Rules<V, All, Root>` | rules by field: one or a list |
| `AsyncValidator<Value, All, Root>` | an asynchronous rule |
| `AsyncRules<V, All, Root>` | asynchronous rules by field |
| `AsyncCheck<Value>` | `{ value: Value; pending: boolean; error: string \| undefined }` |
| `StandardSchema<Input, Output>` | the part of Standard Schema the form uses |
| `FieldErrors<V>` | `{ [field]?: string }` |
| `Flags<V>` | `{ [field]?: true }` |
| `Values` | `object`: the values of a set of fields |
| `Group<Fields>` | the result of `group` |
| `Variants<Key, Cases>` | the result of `variants` |
| `FieldsOf<V>` | the fields of a form by path: `{ customer: string; 'address.city': string }`. Without groups — `V` itself |
| `ValuesIn<V>` | the values of the fields, nested: `V` without the marks of groups |
| `ResetValues<V>` | what `reset` takes as `values`: any part of the values, groups partially too |
| `FormView`, `FieldView`, `ListView`, `RowView` | the results of the hooks; exported from `/react` |

`ValuesOf` gives the type an effect receives from `submitted`:

```ts
const placeOrderFx = createEffect(async (values: ValuesOf<typeof order>) => {
  // ...
});

sample({
  clock: order.submitted,
  fn: ({ values }) => values,
  target: placeOrderFx,
});
```
