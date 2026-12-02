import { combine, createEvent, createStore, sample } from 'effector';
import { Subtasks, Todos, type Todo } from './todos';

export type Filter = 'all' | 'active' | 'completed';

export const filterChanged = createEvent<Filter>();
export const draftChanged = createEvent<string>();
export const draftSubmitted = createEvent();
export const allToggled = createEvent<boolean>();
export const completedCleared = createEvent();
export const subtaskAdded = createEvent<{ todoId: string; title: string }>();

export const $filter = createStore<Filter>('all');
export const $draft = createStore('');
const $lastTodoId = createStore(0);
const $lastSubtaskId = createStore(0);

// `$instances` is an ordinary store: derived data is a plain `combine`.
export const $visibleIds = combine(Todos.$instances, $filter, selectVisibleIds);
export const $counters = Todos.$instances.map(countTodos);

sample({ clock: filterChanged, target: $filter });
sample({ clock: draftChanged, target: $draft });

sample({
  clock: draftSubmitted,
  source: { draft: $draft, lastId: $lastTodoId },
  filter: ({ draft }) => isFilled(draft),
  fn: ({ draft, lastId }) => ({
    id: `todo-${lastId + 1}`,
    data: { title: draft.trim() },
  }),
  target: Todos.create,
});

sample({
  clock: Todos.create,
  source: $lastTodoId,
  fn: lastId => lastId + 1,
  target: $lastTodoId,
});

sample({ clock: Todos.create, target: $draft.reinit });

sample({
  clock: allToggled,
  source: Todos.$ids,
  fn: (ids, completed) => ({ id: ids, payload: completed }),
  target: Todos.events.completedSet,
});

sample({
  clock: completedCleared,
  source: Todos.$instances,
  fn: todos =>
    Object.entries(todos)
      .filter(([, todo]) => todo.completed)
      .map(([id]) => id),
  target: Todos.delete,
});

sample({
  clock: subtaskAdded,
  source: $lastSubtaskId,
  filter: (_, { title }) => isFilled(title),
  fn: (lastId, { todoId, title }) => ({
    id: `subtask-${lastId + 1}`,
    data: { todoId, title: title.trim() },
  }),
  target: Subtasks.create,
});

sample({
  clock: Subtasks.create,
  source: $lastSubtaskId,
  fn: lastId => lastId + 1,
  target: $lastSubtaskId,
});

function isFilled(value: string): boolean {
  return value.trim().length > 0;
}

function selectVisibleIds(todos: Record<string, Todo>, filter: Filter) {
  return Object.entries(todos)
    .filter(
      ([, todo]) =>
        filter === 'all' || (filter === 'completed') === todo.completed,
    )
    .map(([id]) => id);
}

function countTodos(todos: Record<string, Todo>) {
  const all = Object.values(todos);
  const completed = all.filter(todo => todo.completed).length;

  return { total: all.length, completed, active: all.length - completed };
}
