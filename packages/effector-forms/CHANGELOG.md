# Changelog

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
