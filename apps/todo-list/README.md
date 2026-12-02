# Todo list

A todo list with subtasks.

What it shows:

- `model(...)` — a todo is a model instance, created with `todoModel.create`
- `child(...)` — every todo owns an isolated collection of subtasks
- `model.lens` — "mark all" and "clear completed" without ids or loops
- `useModel(model, lens)` — a React list driven by a lens

```bash
pnpm --filter @effector-kit/todo-list-app dev
pnpm --filter @effector-kit/todo-list-app test
```
