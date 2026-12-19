# Examples

These applications use [Models](../packages/effector-models) and [Forms](../packages/effector-forms).
Try the [model and collection demos](https://olovyannikov.github.io/effector-kit/guide/examples)
or the [form demos](https://olovyannikov.github.io/effector-kit/guide/forms-examples).

| App                        | Shows                                                                   |
| -------------------------- | ----------------------------------------------------------------------- |
| [`todo`](./todo)           | `collection`, `child`, `useCollection`                                  |
| [`food`](./food)           | `normalize`, `instances.at` and nested orders and payments with `spawn` |
| [`tickets`](./tickets)     | `@effector-tools/forms`: rows as cards, `variants`                      |
| [`booking`](./booking)     | `union`, `ref`, `useCollection` with a union                            |
| [`tree-todo`](./tree-todo) | a collection as a `child` of itself                                     |
| [`notes`](./notes)         | `model(() => ...)`: a note that saves and pins itself                   |
| [`form`](./form)           | `@effector-tools/forms`: rules, rows, server errors                     |
| [`downloads`](./downloads) | `model(() => ...)`: an instance with its own request                    |
| [`exports`](./exports)     | `spawn(Exports.runFx)` and cancellable notifications                    |

Every app resolves the package from sources (see `vite.config.ts` and
`tsconfig.json`), so nothing has to be built first:

```bash
pnpm install
pnpm --filter @examples/todo dev
pnpm --filter @examples/todo test
```

Each app has model tests (`src/model/model.test.ts`, plain `fork` +
`allSettled`) and a UI test (`src/view/App.test.tsx`).
