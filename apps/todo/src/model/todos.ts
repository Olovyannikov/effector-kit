import { child, collection } from '@effector-tools/models';

export interface Todo {
  title: string;
  completed: boolean;
}

export interface Subtask {
  todoId: string;
  title: string;
  completed: boolean;
}

// An instance is plain immutable data, an instance event is a pure reducer.
export const Todos = collection({
  name: 'todos',
  defaults: { title: '', completed: false } as Todo,
  // `add` makes ids from a counter in the state of the collection: they work
  // in any scope and do not repeat.
  createId: index => `todo-${index}`,
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
  },
});

export const Subtasks = collection({
  name: 'subtasks',
  defaults: { todoId: '', title: '', completed: false } as Subtask,
  createId: index => `subtask-${index}`,
  events: {
    toggled: subtask => ({ ...subtask, completed: !subtask.completed }),
  },
});

// Subtasks belong to a todo: they are deleted together with it.
export const subtasks = child({
  parent: Todos,
  children: Subtasks,
  key: 'todoId',
});
