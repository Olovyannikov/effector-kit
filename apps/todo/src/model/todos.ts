import { child, model } from '@olovyannikov/effector-models';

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
export const Todos = model({
  name: 'todos',
  defaults: { title: '', completed: false } as Todo,
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    completedSet: (todo, completed: boolean) =>
      todo.completed === completed ? todo : { ...todo, completed },
  },
});

export const Subtasks = model({
  name: 'subtasks',
  defaults: { todoId: '', title: '', completed: false } as Subtask,
  events: {
    toggled: subtask => ({ ...subtask, completed: !subtask.completed }),
  },
});

// Subtasks belong to a todo: they are deleted together with it.
export const subtasks = child({
  parent: Todos,
  model: Subtasks,
  key: 'todoId',
});
