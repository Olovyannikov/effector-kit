# Tree todo list on `@effector-tools/models`

Todos nested to any depth, with filters, editing in place and counters of
subtasks. The interface and the styles repeat the
[tree-todo-list](https://github.com/effector/model/tree/main/apps/tree-todo-list)
reference application.

What it shows:

- a model as a `child` of itself — a tree; deleting a todo deletes its branch
- lenses for "clear completed" and "toggle all"
- instance events for editing over a draft
- `computed` with `get` — numbers that depend on a whole branch
- `normalize` with `recursive` — the initial tree from a nested document
- a reducer returning `null` — "+" with nothing typed opens an empty subtask
  to type in, and a subtask left without a title deletes itself
- a recursive component: every todo subscribes to its own instance and to
  the ids of its subtasks

```bash
pnpm --filter @examples/tree-todo dev
pnpm --filter @examples/tree-todo test
```
