# Examples

Small applications built on
[`@effector-tools/models`](../packages/effector-models) and
[`@effector-tools/forms`](../packages/effector-forms). All of them
run on the [examples page](https://olovyannikov.github.io/effector-kit/examples)
of the documentation.

| App                        | Shows                                                          |
| -------------------------- | -------------------------------------------------------------- |
| [`todo`](./todo)           | `model`, `child`, `useCollection`                              |
| [`food`](./food)           | nested data from a backend, `set`, lenses, `autoCreate`        |
| [`tickets`](./tickets)     | `@effector-tools/forms`: rows as cards, `variants`             |
| [`booking`](./booking)     | `union`, `ref`, `useCollection` with a union                   |
| [`tree-todo`](./tree-todo) | a model as a `child` of itself: a tree of any depth            |
| [`notes`](./notes)         | `model(() => ...)`: a note that saves and pins itself          |
| [`form`](./form)           | `@effector-tools/forms`: rules, rows, server errors            |
| [`downloads`](./downloads) | `model(() => ...)`: an instance with its own request           |
| [`exports`](./exports)     | a process as a model: `spawn`, `effect`, `serialize: 'ignore'` |

Every app resolves the package from sources (see `vite.config.ts` and
`tsconfig.json`), so nothing has to be built first:

```bash
pnpm install
pnpm --filter @examples/todo dev
pnpm --filter @examples/todo test
```

Each app has model tests (`src/model/model.test.ts`, plain `fork` +
`allSettled`) and a UI test (`src/view/App.test.tsx`).
