# Tree todo list on `@effector-tools/models`

Todos nested to any depth, with filters, editing in place and counters of
subtasks. The interface and styles are based on the
[tree-todo-list](https://github.com/effector/model/tree/main/apps/tree-todo-list)
reference application.

The model in `src/model` is shared. `src/view/react` and `src/view/vue` only
render it. The dev server opens React at `/` and Vue at `/vue/`.

## Model

- A task can be a `child` of another task in the same model. Deleting it removes its whole branch.
- `normalize` uses `recursive: true` to load all levels with one rule.
- The “toggle all” and “clear completed” actions update or delete a selection from `Todos.instances.filter`.
- `computed` reads each child's counters with `get` to count all descendants and those visible under the current filter.

## React

- `useList` renders root tasks by id. Turn on title sorting to reorder the roots with `sortBy`. Subtasks stay in their original order.
- Each task uses `useModel` for editing and `useStoreMap` for its counters and child ids.

## Vue

- `TodoItem.vue` renders itself for each child id. It reads the task and its
  commands with `useModel`, and the child ids and counters with `useStoreMap`.
- Text fields and the sort checkbox use `v-model` over a writable `computed`. It
  reads the store and writes through an event or a command of the model.
- `EffectorScopePlugin` provides the scope seeded before mounting.

`vue-tsc` checks both views. It loads `typescript/lib/tsc`, which TypeScript 7 no
longer exports, so the app uses TypeScript 6.

```bash
pnpm --filter @examples/tree-todo dev
pnpm --filter @examples/tree-todo test
```
