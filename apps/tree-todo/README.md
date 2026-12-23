# Tree todo list on `@effector-tools/models`

Todos nested to any depth, with filters, editing in place and counters of
subtasks. The interface and styles are based on the
[tree-todo-list](https://github.com/effector/model/tree/main/apps/tree-todo-list)
reference application.

- A task can be a `child` of another task in the same model. Deleting it removes its whole branch.
- `normalize` uses `recursive: true` to load all levels with one rule.
- The “toggle all” and “clear completed” actions update or delete a selection from `Todos.instances.filter`.
- `computed` reads each child's counters with `get` to count all descendants and those visible under the current filter.
- `useList` renders root tasks by id. Turn on title sorting to reorder the roots with `sortBy`. Subtasks stay in their original order.
- Each task uses `useModel` for editing and `useStoreMap` for its counters and child ids.

```bash
pnpm --filter @examples/tree-todo dev
pnpm --filter @examples/tree-todo test
```
