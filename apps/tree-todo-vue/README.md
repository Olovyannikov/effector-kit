# Tree todo list with Vue and `@effector-tools/models`

This example imports the model and styles of the [React version](../tree-todo),
which also holds the model tests. Only the view is written for Vue.
Double-click a title to edit it. Type a title in the top field and press Enter
to add a root task, or click "+" on a task to add a subtask.

- `child` links tasks in the same model. Deleting a task removes its branch.
- `normalize` loads the tree with one recursive rule.
- `filter` selects tasks for the bulk actions. `sortBy` orders only the roots.
- `TodoItem.vue` renders itself for each child id. It reads the task and its
  commands with `useModel`, and the child ids and counters with `useStoreMap`.
- `EffectorScopePlugin` provides the scope seeded before mounting.

The app uses TypeScript 6 for template checks because `vue-tsc` loads
`typescript/lib/tsc`, which TypeScript 7 no longer exports.

```bash
pnpm --filter @examples/tree-todo-vue dev
pnpm --filter @examples/tree-todo-vue test
pnpm --filter @examples/tree-todo-vue typecheck
```
