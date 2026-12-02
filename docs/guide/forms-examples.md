# Examples: forms

A complete application from the
[`apps`](https://github.com/Olovyannikov/effector-kit/tree/main/apps)
directory, running right on this page, with model tests and a UI test. The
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

## Run locally

```bash
git clone https://github.com/Olovyannikov/effector-kit.git
cd effector-kit
pnpm install
pnpm --filter @examples/form dev
```
