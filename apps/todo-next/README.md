# Todo list on `@olovyannikov/effector-models`

The same todo list as [`todo-list`](../todo-list), built on the keyed models
package: instances are plain immutable data, instance events are pure
reducers.

What it shows:

- `model({ name, defaults, events })` — todos and subtasks
- `child(...)` — subtasks belong to a todo and are deleted with it
- derived data as an ordinary `combine` over `$instances`
- `useModel` — one hook per item: its state, events and what it needs from
  the subtasks; every item subscribes to its own instance

```bash
pnpm --filter @effector-kit/todo-next-app dev
pnpm --filter @effector-kit/todo-next-app test
```
