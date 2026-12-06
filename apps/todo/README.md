# Todo list on `@effector-tools/models`

A todo list with subtasks: instances are plain immutable data, instance
events are pure reducers.

What it shows:

- `collection({ name, defaults, events })` — todos and subtasks
- `child(...)` — subtasks belong to a todo and are deleted with it
- `lens(...)` — filters, counters, "mark all" and "clear completed" as named
  selections
- `useCollection` — one hook per item: its state, events and what it needs from
  the subtasks; every item subscribes to its own instance

```bash
pnpm --filter @examples/todo dev
pnpm --filter @examples/todo test
```
