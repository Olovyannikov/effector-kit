# Tickets order on `@effector-tools/models`

Passengers of an order. Every passenger is a small form with a document, and
the fields of the document depend on its type. The interface and the data
repeat the
[tickets-order](https://github.com/effector/model/tree/main/apps/tickets-order)
reference application.

What it shows:

- `set` for "the amount of passengers": those who stay are kept as they are
- instance events as edits that fit only some types of a document
- `computed` — the errors of every passenger from a yup schema
- `useModel` — a card rerenders alone

```bash
pnpm --filter @examples/tickets dev
pnpm --filter @examples/tickets test
```
