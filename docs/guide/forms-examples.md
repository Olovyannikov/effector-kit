# Examples: forms

Complete applications from the
[`apps`](https://github.com/Olovyannikov/effector-kit/tree/main/apps)
directory, running right on this page, with model tests and UI tests. The
examples of the models are on [their own page](./examples).

## Order form

A form with a list of items on
[`@effector-tools/forms`](./forms).

- rules are pure functions; an error appears when the field loses focus
- rows of the form with their own fields and rules
- an asynchronous rule checks the address on the server — try
  `taken@example.com`; sending waits for the check
- an error that comes with the answer to the order is put into the field —
  try `blocked@example.com`
- every field is its own subscription

<Demo app="form" title="Order form · @effector-tools/forms" :height="640" />

## Tickets order

A list of passengers of an order: every passenger is a small form with a
document, and the fields of the document depend on its type. The interface
repeats the
[tickets-order](https://github.com/effector/model/tree/main/apps/tickets-order)
reference application.

- the passengers are rows of a form on
  [`@effector-tools/forms`](./forms); a card is one `useListRow` and
  rerenders alone
- a document is a group with [variants](./forms#variants): only the fields
  of the current type exist, their rules run only for that type, and
  switching the type starts the document over
- what a document does is a [part](./forms#parts-of-a-group) described in
  its own file and tested without the form and the passenger; the group
  mounts it
- errors are ordinary rules of the form: synchronous, so they never lag
  behind the values
- the amount of passengers adds rows at the end or removes them from the
  end, several at once

<Demo app="tickets" title="Tickets order · @effector-tools/forms" :height="900" />

## Run locally

```bash
git clone https://github.com/Olovyannikov/effector-kit.git
cd effector-kit
pnpm install
pnpm --filter @examples/form dev
```
