# Examples

Small applications built on
[`@effector-tools/models`](../packages/effector-models) and
[`@effector-tools/forms`](../packages/effector-forms). All of them
run on the [examples page](https://olovyannikov.github.io/effector-kit/examples)
of the documentation.

| App                        | Shows                                                     |
| -------------------------- | --------------------------------------------------------- |
| [`todo`](./todo)           | `model`, `child`, `useModel`                              |
| [`food`](./food)           | `upsert`, cascade delete, an aggregate over the children  |
| [`tickets`](./tickets)     | a list of forms: documents of different types, validation |
| [`booking`](./booking)     | `union`, `ref`, `useModel` with a union                   |
| [`tree-todo`](./tree-todo) | a model as a `child` of itself: a tree of any depth       |
| [`notes`](./notes)         | optimistic creation: `rename`, aliases, facts             |
| [`form`](./form)           | `@effector-tools/forms`: rules, rows, server errors       |

Every app resolves the package from sources (see `vite.config.ts` and
`tsconfig.json`), so nothing has to be built first:

```bash
pnpm install
pnpm --filter @examples/todo dev
pnpm --filter @examples/todo test
```

Each app has model tests (`src/model/model.test.ts`, plain `fork` +
`allSettled`) and a UI test (`src/view/App.test.tsx`).
