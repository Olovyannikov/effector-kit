import { type CreateParams, lens } from '@effector-tools/models';
import { combine, createEvent, createStore, sample } from 'effector';
import { type Subtask, Subtasks, type Todo, Todos } from './todos';

export type Filter = 'all' | 'active' | 'completed';

export const filterChanged = createEvent<Filter>();
export const draftChanged = createEvent<string>();
export const draftSubmitted = createEvent();
export const allToggled = createEvent<boolean>();
export const completedCleared = createEvent();
export const subtaskAdded = createEvent<{ todoId: string; title: string }>();
/** The start of the application: the todos and subtasks to begin with. */
export const appStarted = createEvent<{
  todos: CreateParams<Todo>[];
  subtasks: CreateParams<Subtask>[];
}>();

export const $filter = createStore<Filter>('all');
export const $draft = createStore('');
const $lastTodoId = createStore(0);
const $lastSubtaskId = createStore(0);

// A lens describes a selection of todos. It gives stores (what is selected
// now) and events (what to do with the selected) — nothing has to be looped.
const all = lens(Todos);
const completed = all.where(todo => todo.completed);
const active = all.where(todo => !todo.completed);

// A predicate with a source reads another store: the selection follows the filter.
const visible = all.where(
  $filter,
  (todo, filter) =>
    filter === 'all' || todo.completed === (filter === 'completed'),
);

export const $visibleIds = visible.$ids;
export const $counters = combine({
  total: all.$count,
  completed: completed.$count,
  active: active.$count,
});

sample({ clock: appStarted, fn: ({ todos }) => todos, target: Todos.create });
sample({
  clock: appStarted,
  fn: ({ subtasks }) => subtasks,
  target: Subtasks.create,
});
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

// Set `completed` on every todo: a lens on a field of all instances.
sample({ clock: allToggled, target: all.field('completed').set });

// Delete what the lens selects at the moment of the write.
sample({ clock: completedCleared, target: completed.delete });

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
