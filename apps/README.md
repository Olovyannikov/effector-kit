# Examples

Small applications built with `@effector-kit/models` and `@effector-kit/react`.

| App                                | Shows                                                          |
| ---------------------------------- | -------------------------------------------------------------- |
| [`todo-list`](./todo-list)         | `model`, `child`, lenses with `where` / `delete`, list by lens |
| [`food-order`](./food-order)       | retained instances by id, `child`, effects next to models      |
| [`tickets-order`](./tickets-order) | `union`, `ref`, `lens.match`, `single()` lens                  |

[`todo-next`](./todo-next) is the same todo list built on
`@olovyannikov/effector-models` (`model`, `child`, per-instance hooks).

Every app resolves the kit from sources (see `vite.config.ts` and
`tsconfig.json`), so nothing has to be built first:

```bash
pnpm install
pnpm --filter @effector-kit/todo-list-app dev
```

Each app has model tests (`src/model/model.test.ts`, plain `fork` +
`allSettled`) and a UI test (`src/view/App.test.tsx`).
