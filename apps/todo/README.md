# Todo list on `@effector-tools/models`

Todos and subtasks are object models. Each stores the list as plain data and
exposes a `toggled` command.

- [Models](src/model/todos.ts) use `child({ parent, children, field: 'todoId' })` to remove a todo's subtasks when it is deleted.
- [Initial data](src/model/seed.ts) enters the fork through `instances.seed`. The form creates new rows through `instances.addFx`.
- [List logic](src/model/list.ts) uses `instances.filter` for the visible ids and counters. `completed.delete` removes the rows that match when the command runs.
- [The list](src/view/App.tsx) uses `useList` keyed by id. [Each item](src/view/TodoItem.tsx) reads its own row through `useModel` and selects child ids and progress with `useStoreMap`.

```bash
pnpm --filter @examples/todo dev
pnpm --filter @examples/todo test
```
