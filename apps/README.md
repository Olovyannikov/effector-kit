# Examples

These applications use [Models](../packages/effector-models) and [Forms](../packages/effector-forms).
Try the [model demos](https://olovyannikov.github.io/effector-kit/guide/examples)
or the [form demos](https://olovyannikov.github.io/effector-kit/guide/forms-examples).

| App                                | Shows                                                                   |
| ---------------------------------- | ----------------------------------------------------------------------- |
| [`todo`](./todo)                   | object `model`, `child`, `useModel`                                     |
| [`food`](./food)                   | `normalize`, `instances.at` and nested orders and payments with `spawn` |
| [`tickets`](./tickets)             | `@effector-tools/forms`: rows as cards, `variants`                      |
| [`booking`](./booking)             | `union`, `ref`, `useModel` with a union                                 |
| [`tree-todo`](./tree-todo)         | an object model as a `child` of itself                                  |
| [`tree-todo-vue`](./tree-todo-vue) | the same tree with Vue, `useModel` and recursive components             |
| [`notes`](./notes)                 | `model(() => ...)`: a note that saves and pins itself                   |
| [`form`](./form)                   | `@effector-tools/forms`: rules, rows, server errors                     |
| [`downloads`](./downloads)         | `model(() => ...)`: an instance with its own request                    |
| [`exports`](./exports)             | `spawn(Exports.runFx)` and cancellable notifications                    |

Every app resolves the package from sources (see `vite.config.ts` and
`tsconfig.json`), so nothing has to be built first:

```bash
pnpm install
pnpm --filter @examples/todo dev
pnpm --filter @examples/todo test
```

Each app has model tests (`src/model/model.test.ts`, plain `fork` +
`allSettled`) and a UI test (`src/view/App.test.tsx` or `src/view/App.test.ts` for Vue).
