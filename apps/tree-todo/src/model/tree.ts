import { createEvent, createStore, sample } from 'effector';
import { child, model } from '@olovyannikov/effector-models';

export interface Todo {
  /** `null` for a root todo. */
  parentId: string | null;
  title: string;
  completed: boolean;
}

export const Todos = model({
  name: 'tree-todos',
  defaults: { parentId: null, title: '', completed: false } as Todo,
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
  },
});

// A model can be a child of itself: that is a tree of any depth.
// Deleting a todo deletes its whole branch.
export const todos = child({ parent: Todos, model: Todos, key: 'parentId' });

export const todoAdded = createEvent<{
  parentId: string | null;
  title: string;
}>();
export const completedCleared = createEvent();

const $lastId = createStore(0);

export const $rootIds = Todos.$instances.map(selectRootIds);
export const $counters = Todos.$instances.map(countTodos);

sample({
  clock: todoAdded,
  source: $lastId,
  filter: (_, { title }) => title.trim().length > 0,
  fn: (lastId, { parentId, title }) => ({
    id: `todo-${lastId + 1}`,
    data: { parentId, title: title.trim() },
  }),
  target: Todos.create,
});

sample({
  clock: Todos.create,
  source: $lastId,
  fn: lastId => lastId + 1,
  target: $lastId,
});

sample({
  clock: completedCleared,
  source: Todos.$instances,
  fn: instances =>
    Object.entries(instances)
      .filter(([, todo]) => todo.completed)
      .map(([id]) => id),
  target: Todos.delete,
});

function selectRootIds(instances: Record<string, Todo>): string[] {
  return Object.entries(instances)
    .filter(([, todo]) => todo.parentId === null)
    .map(([id]) => id);
}

function countTodos(instances: Record<string, Todo>) {
  const all = Object.values(instances);

  return {
    total: all.length,
    completed: all.filter(todo => todo.completed).length,
  };
}
