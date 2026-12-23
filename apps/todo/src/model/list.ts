import { combine, createEvent, createStore, sample } from 'effector';
import { Subtasks, Todos } from './todos';

export type Filter = 'all' | 'active' | 'completed';

export const filterChanged = createEvent<Filter>();
export const draftChanged = createEvent<string>();
export const draftSubmitted = createEvent();
export const allToggled = createEvent<boolean>();
export const completedCleared = createEvent();
export const subtaskAdded = createEvent<{ todoId: string; title: string }>();

export const $filter = createStore<Filter>('all');
export const $draft = createStore('');

const all = Todos.instances;
const completed = all.filter(todo => todo.completed);
const active = all.filter(todo => !todo.completed);

const visible = all.filter(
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

sample({ clock: filterChanged, target: $filter });
sample({ clock: draftChanged, target: $draft });

// Creating a todo elsewhere must leave the current draft intact.
sample({
  clock: draftSubmitted,
  source: $draft,
  filter: isFilled,
  fn: draft => ({ payload: { title: draft.trim() } }),
  target: [all.addFx, $draft.reinit],
});

sample({
  clock: allToggled,
  source: all.$ids,
  fn: (id, completed) => ({ id, payload: { completed } }),
  target: all.update,
});

sample({ clock: completedCleared, target: completed.delete });

sample({
  clock: subtaskAdded,
  filter: ({ title }) => isFilled(title),
  fn: ({ todoId, title }) => ({ payload: { todoId, title: title.trim() } }),
  target: Subtasks.instances.addFx,
});

function isFilled(value: string): boolean {
  return value.trim().length > 0;
}
