# Tickets order on `@effector-tools/forms`

Passengers of an order. Every passenger is a small form with a document, and
the fields of the document depend on its type. The interface and the data
repeat the
[tickets-order](https://github.com/effector/model/tree/main/apps/tickets-order)
reference application.

What it shows:

- rows of a form as cards: `useListRow` — a card rerenders alone
- `variants` — a document whose fields depend on its type
- `part` — the logic of a document lives in `src/model/document.ts`, is
  tested on its own (`document.test.ts`) and is mounted into the group
- rules that read the row: a middle name is required unless there is none
- `append` with `count` and `remove` of several rows for "the amount of
  passengers"

```bash
pnpm --filter @examples/tickets dev
pnpm --filter @examples/tickets test
```
