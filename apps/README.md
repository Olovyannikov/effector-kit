# Examples

Small applications built with `@effector-kit/models` and `@effector-kit/react`.

| App                                | Shows                                                          |
| ---------------------------------- | -------------------------------------------------------------- |
| [`todo-list`](./todo-list)         | `model`, `child`, lenses with `where` / `delete`, list by lens |
| [`food-order`](./food-order)       | retained instances by id, `child`, effects next to models      |
| [`tickets-order`](./tickets-order) | `union`, `ref`, `lens.match`, `single()` lens                  |

## On `@olovyannikov/effector-models`

The same three applications built on the keyed models package (each one
passes the UI test of its counterpart unchanged) and a tree example that
exists only here.

| App                                  | Shows                                                |
| ------------------------------------ | ---------------------------------------------------- |
| [`todo-next`](./todo-next)           | `model`, `child`, per-instance hooks                 |
| [`food-next`](./food-next)           | `upsert`, `child` with cascade delete, `useChildIds` |
| [`tickets-next`](./tickets-next)     | `union`, `ref`, `useUnionInstance`                   |
| [`tree-todo-next`](./tree-todo-next) | a model as a `child` of itself: a tree of any depth  |

Every app resolves the kit from sources (see `vite.config.ts` and
`tsconfig.json`), so nothing has to be built first:

```bash
pnpm install
pnpm --filter @effector-kit/todo-list-app dev
```

Each app has model tests (`src/model/model.test.ts`, plain `fork` +
`allSettled`) and a UI test (`src/view/App.test.tsx`).
