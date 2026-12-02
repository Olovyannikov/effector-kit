# Tree todo list on `@olovyannikov/effector-models`

Todos nested to any depth.

What it shows:

- a model as a `child` of itself — a tree
- deleting a node deletes its whole branch
- a recursive component: every node subscribes to its own instance and to
  the ids of its children

```bash
pnpm --filter @effector-kit/tree-todo-next-app dev
pnpm --filter @effector-kit/tree-todo-next-app test
```
