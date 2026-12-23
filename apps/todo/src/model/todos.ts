import { child, model, type StateOf } from '@effector-tools/models';

export const Todos = model(
  { title: '', completed: false },
  { toggled: todo => ({ ...todo, completed: !todo.completed }) },
  { name: 'todos', createId: index => `todo-${index}` },
);

export const Subtasks = model(
  { todoId: '', title: '', completed: false },
  { toggled: subtask => ({ ...subtask, completed: !subtask.completed }) },
  { name: 'subtasks', createId: index => `subtask-${index}` },
);

export type Todo = StateOf<typeof Todos>;
export type Subtask = StateOf<typeof Subtasks>;

export const subtasks = child({
  parent: Todos,
  children: Subtasks,
  field: 'todoId',
});

export const $doneByTodo = Subtasks.instances.$items.map(items => {
  const counts = new Map<string, number>();
  for (const { todoId, completed } of items) {
    if (completed) counts.set(todoId, (counts.get(todoId) ?? 0) + 1);
  }
  return counts;
});
