# Changelog

## Unreleased

- Vue 3.5.0 and 3.5.1 now preserve unchanged form snapshots, avoiding extra renders when unrelated fields change.
- Forms and the React, Solid and Vue bindings work without `@effector-tools/models`.
- Read instances by id from `form.$state`. The previous `form.model.$instances` path remains available, as do the existing snapshot format and sid.
- **Breaking change.** `form.model` no longer exposes a full `Collection`. Replace direct collection writes with form events such as `change`, `patch`, `reset` and `delete`. Use canonical form ids. Aliases in old snapshots are no longer resolved. The compatibility layer retains snapshot access, `seed`, `restore` and `clear`.

## 0.4.2

### Changed

- Requires `@effector-tools/models` 0.13.x. Forms keep the collection API.

### Fixed

- Solid declarations now type-check in CommonJS projects with Node16
  module resolution and `skipLibCheck: false`.

## 0.4.1

### Fixed

- Fields that exist only in a variant other than the initial one are fields
  of the form now: `isDirty`, `setErrors`, schema errors on the field and
  `submit` see them.
- An answer of an asynchronous check is taken only from the run that is
  going on: after `delete` or `reset` and a new instance with the same value,
  the old answer is dropped and the fresh one is taken.
- `patch` and `lists.x.patch` in `validateOn: 'change'` no longer check fields
  passed as `undefined`.
- `setErrors({ field: null })` clears only an error set by `setErrors`, not
  one found by the rules.

## 0.4.0

### Added

- `form.delete(id | ids)`: forgets instances of a form. Before, the only way
  was `form.model.delete`, which went through the collection.
- `form.$ids`: the ids of the instances that were written to.

### Changed

- `form.model` is documented as low-level access for reading, `serialize` and
  `fork`; writing into it bypasses validation.

## 0.3.16

### Changed

- Requires `@effector-tools/models` 0.10. `form.model.$state` is read-only
  now, as in every collection.

## 0.3.15

### Changed

- Requires `@effector-tools/models` 0.7: the state of a form is a
  `collection`. The API of the forms is the same; `form.model` is now typed
  as `Collection`.

## 0.3.14

### Changed

- Requires `@effector-tools/models` 0.6. The forms use nothing of what that
  version renamed or removed; the API of the forms is the same.

## 0.3.13

### Changed

- Requires `@effector-tools/models` 0.5. The forms use nothing of what that
  version removed; the API of the forms is the same.

## 0.3.12

### Changed

- Requires `@effector-tools/models` 0.4. The forms use nothing of what that
  version removed; the API of the forms is the same.

## 0.3.11

### Changed

- Requires `@effector-tools/models` 0.3. The forms use nothing of what that
  version removed; the API of the forms is the same.

## 0.3.10

### Added

- **Vue bindings** — `@effector-tools/forms/vue`: `useForm`, `useField`,
  `useList`, `useListField`, `useListRow` and `useFormValues` on top of
  `effector-vue/composition` (Vue 3.4 and later).

  ```html
  <input :value="email.value" @input="email.change($event.target.value)" />
  ```

  The results are plain objects whose properties are tracked when read; the
  id of the form and the id of a row may be refs or getters. Needs
  `@effector-tools/models` 0.2.16. `effector-vue` and `vue` are optional
  peer dependencies.

## 0.3.9

### Added

- **Solid bindings** — `@effector-tools/forms/solid`: `useForm`,
  `useField`, `useList`, `useListField`, `useListRow` and
  `useFormValues` on top of `effector-solid` (Solid 1.x).

  ```tsx
  const email = useField(order, 'email');

  <input
    value={email.value}
    onInput={event => email.change(event.currentTarget.value)}
  />;
  ```

  The results are read like `props` — each property is tracked when read;
  the id of the form and the id of a row may be functions. Needs
  `@effector-tools/models` 0.2.15. `effector-solid` and `solid-js` are
  optional peer dependencies.

## 0.3.8

### Changed

- The values of a form with groups keep the order of its description: a
  group stays where it is declared instead of moving to the front. What
  `getValues`, `submitted` and `useFormValues` give reads the same way as
  `initial` — in a preview and in a request.

## 0.3.7

### Added

- **`patch({ values })`** of a form and **`patch({ row, values })`** of a
  list — several fields in one write. Linked fields change together: the
  rules never see one of them without the other, and the model is updated
  once.

  ```ts
  sample({
    clock: middlenameToggled,
    fn: ({ row, hasMiddlename }) => ({
      row,
      values: hasMiddlename
        ? { hasMiddlename }
        : { hasMiddlename, middlename: null },
    }),
    target: order.lists.passengers.patch,
  });
  ```

  Fields are named by their paths, as in `change`; `undefined` leaves a
  field as it is. The switch of a `variants` group is written first, so the
  fields of the new variant can come in the same write.

## 0.3.6

### Added

- **`useListRow(form, list, row)`** — a whole row in one hook: `values`,
  `errors` and `touched` by the paths of the fields, `change` and `blur`.
  For a card that shows every field of a row.
- `append` of a list takes `count` — several equal rows at once; `remove`
  takes an array of rows.

### Changed

- After the switch of a `variants` group changes, the fields of the new
  variant are checked at once if the group was already checked: switching
  no longer hides errors until the next edit.

## 0.3.5

### Added

- **`variants(key, cases)`** — a group whose set of fields depends on the
  value of one of them: a document with different fields for every type.

  ```ts
  document: variants('type', {
    passport: { number: '' },
    foreign: { number: '', citizenship: null as string | null },
  });
  ```

  - Writing the switch starts the group over with the fields of the new
    variant.
  - The rules of a field that the current variant does not have are not
    run; such a field cannot be written or given an error.
  - The values hold the current variant only, and their type is a union
    told apart by the switch.
  - Works in the form and in the rows of a list.

## 0.3.4

### Added

- **Groups in the rows of a list.** `group` in `initial` of a list works as
  in the form itself: the fields of a row are addressed by path in
  `change`, `blur`, `setErrors`, the rules and `useListField`.

  ```ts
  lists: {
    passengers: {
      initial: { name: '', document: group({ type: 'passport', number: '' }) },
      validate: { 'document.number': required('Enter the number') },
    },
  }
  ```

  The second argument of a rule of a row is the nested row; `append` and
  `reset` take nested rows; an issue of the schema of the form goes to the
  field of the row named by its path.

### Fixed

- The nested values of a form with groups keep their references while the
  values are the same: `useFormValues` no longer rerenders on a write that
  changes no value.

## 0.3.3

### Added

- **Groups of fields**: a nested object in `initial` marked with `group`.
  A field of a group is named by its path:

  ```ts
  const order = form({
    name: 'order',
    initial: { customer: '', address: group({ city: '', zip: '' }) },
    validate: { 'address.city': required('Enter a city') },
  });

  useField(order, 'address.city');
  ```

  - Every field of a group has its own error, `touched`, `dirty`, rules
    (ordinary and asynchronous) and subscription.
  - Groups nest to any depth; paths are checked by types.
  - The values are nested in `submitted`, `getValues`, `useFormValues`, in
    the arguments of rules and in `reset`; the state keeps fields by path.
  - An issue of the schema of the form goes to the field named by its path.

Forms without groups are not affected: an object that is not marked stays
one value of one field. Rows of a list cannot contain groups yet.

## 0.3.2

### Added

- **`submitted` carries `output`** — the result of the schema of the form:
  trimmed strings, coerced numbers, defaults. `values` stay as they were
  entered, and the form itself keeps the entered text. Without a schema
  `output` is the same as `values`.
- The type of `output` is taken from the schema (zod 4 and valibot are
  covered by tests); `OutputOf<typeof form>` gives it by name.
- `StandardSchema`, `Form` and `FormConfig` have a type parameter for the
  output; code that does not name it is not affected.

## 0.3.1

### Added

- **Asynchronous rules**: `validateAsync` of a form and of a list. A rule
  returns a promise with an error message.
  - It starts when the field has passed the ordinary rules and the schema,
    at the moment `validateOn` names.
  - A result belongs to the value it was requested for: a change of the
    field drops it, a late answer is ignored, a checked value is not checked
    again.
  - `submit` waits: `submitted` or `rejected` fires when the last check
    finishes. Editing the form while it waits cancels the submit.
  - A rejected promise becomes the error of the field.
- State: `async` in every set of fields, `awaiting` in the form;
  `form.isValidating(state)`.
- React: `useField().validating`, `useForm().isValidating` and
  `isSubmitting`.

Forms without asynchronous rules work as before; the state has two new
fields, `async` and `awaiting`.

## 0.3.0

The package is renamed: **`@effector-tools/forms`** instead of
`@olovyannikov/effector-forms`, and it depends on `@effector-tools/models`.
Replace the names in `package.json` and in the imports. This version is the
last one published under the old name as well; later ones come out only as
`@effector-tools/forms`.

A second review, of the rewritten 0.2.0.

### Breaking

- `FieldsState` has `checked`; `ListState` has `initialRows`. State
  serialized by 0.2.0 does not hydrate.
- `reset()` without arguments returns to the values loaded with the last
  `reset({ values, lists })`, rows included, instead of the empty form. To
  clear a form completely, pass empty values: `reset({ values: {} })`.
- The errors of a list and of the form appear with the first submit or
  `validate()`; in `change` mode they used to appear on the first keystroke
  anywhere.

### Fixed

- **A callable schema as a field rule** (arktype) was run as a rule function:
  a valid value became its own error and the form could never be submitted.
- **A field stopped being rechecked** in `change` mode once it was back at
  its initial value with no error, and in `submit` mode after `validate()`.
  The form now remembers which fields have been checked.
- **An error set with `setErrors` was replaced by a rule error** when another
  field changed. It now stays until its own field changes or the whole form
  is checked, as documented.
- A list or a field named like an `Object.prototype` key (`constructor`,
  `toString`) made `form()` throw or gave `useField().error` a function.
- Lists described with an `interface` were rejected by the types when the
  generic parameters were given explicitly.
- `NaN` values: a pristine form with a `NaN` initial value was always dirty,
  and writing `NaN` over `NaN` produced a new state.
- `validate()` on an already validated form returned a new state object and
  fired `applied` for nothing.
- A schema path with an empty segment (`['items', '', 'title']`) was read as
  row 0.

## 0.2.0

A review of 0.1.0 found that an invalid form could reach `submitted`. The
fixes change the shape of the state.

### Breaking

- `FormState` has `formError` and `manual`; `ListState` has `error` and
  `initialIds` instead of `changed`. State serialized by 0.1.0 does not
  hydrate.
- `validate()` and `submit` drop errors set with `setErrors`; before, only
  `submit` did, and `blur` dropped them too (see below).
- `form(...)` throws when a list has the same name as a field.
- After `reset` of a form that had rows, the state is no longer the same
  object as `initialState`: the counter of row ids is kept.

### Fixed

- **An invalid form could be submitted.** Schema issues without a path, on a
  list itself (`['items']`) or inside a field value (`['tags', 0]`) were
  dropped, and so was the "async is not supported" issue of a form `schema`.
  Every issue now lands in the field, the row field, the list
  (`useList().error`) or the form (`useForm().error`), and all of them count
  in `isValid`.
- **Rules of fields missing from the values did not run**: an optional field
  not listed in `initial`, or a field that lost its key in JSON after
  `serialize`.
- **`blur` erased an error set with `setErrors`** without the value
  changing. Such an error now stays until the field changes or the whole
  form is checked.
- **Rules that read other fields went stale.** A change revalidated only the
  changed field: fixing `password` left "Passwords differ" on `repeat`, and
  breaking it left the form valid. Every field that has been checked is now
  rechecked on each change of the form.
- `reset({ values })` and `append({ values })` let an explicit `undefined`
  overwrite the initial value.
- Row ids were reused after `reset`, so React kept the state of an old row
  for a new one.
- Values described with an `interface` were rejected by the types.
- `useFormValues` rerendered when no value changed (a blur of a row, a
  validation).
- A rule or a schema that throws made `submit` a silent no-op: the message of
  the exception is now the error.
- `move` with a fractional or non-numeric `to`, `setErrors` for an unknown
  field.

### Added

- `useForm().error` and `useList().error`.
- A rule of a row gets the values of the whole form as the third argument.
- A list is dirty when its rows differ from the ones it was reset with:
  adding a row and removing it leaves the form pristine.

## 0.1.0

The first release.

- `form({ name, initial, validate, lists, schema, validateOn })` — a form as
  a keyed model: one immutable state per instance, every action is a pure
  reducer.
- Units: `change`, `blur`, `setErrors`, `validate`, `reset`, `submit`; facts
  `submitted` and `rejected`.
- Validation: rule functions, `required`, and any
  [Standard Schema](https://standardschema.dev) as a rule of a field or as a
  schema of the whole form. Synchronous only.
- Lists of rows with their own fields and rules: `append`, `remove`, `move`,
  `change`, `blur`, `setErrors`.
- Several independent instances of one form, addressed by `id`.
- React: `useForm`, `useField`, `useList`, `useListField`, `useFormValues` —
  every field is its own subscription.
