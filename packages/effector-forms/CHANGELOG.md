# Changelog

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
