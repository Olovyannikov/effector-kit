# Order form on `@olovyannikov/effector-forms`

An order form with a list of items, validation and an error that comes from
the server.

What it shows:

- `form({ initial, validate, lists })` — fields, rules and rows described once
- `validateOn: 'blur'` — an error appears when the field loses focus and then
  follows every change
- `submitted` — fires only for a valid form; an effect sends the values
- `setErrors` — a server error is put into the field
- `useForm`, `useField`, `useList`, `useListField` — every field is its own
  subscription

```bash
pnpm --filter @examples/form dev
pnpm --filter @examples/form test
```
