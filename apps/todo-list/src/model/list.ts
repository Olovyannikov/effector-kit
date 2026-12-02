import { createEvent, createStore, sample } from 'effector';
import { createId } from './id';
import { isFilled, normalizeTitle, todoModel } from './todo';

export type Filter = 'all' | 'active' | 'completed';

export const filterChanged = createEvent<Filter>();
export const draftChanged = createEvent<string>();
export const draftSubmitted = createEvent();
export const allToggled = createEvent<boolean>();
export const completedCleared = createEvent();
export const todoRemoved = createEvent<string>();

export const $filter = createStore<Filter>('all');
export const $draft = createStore('');

sample({ clock: filterChanged, target: $filter });
sample({ clock: draftChanged, target: $draft });

sample({
  clock: draftSubmitted,
  source: $draft,
  filter: isFilled,
  fn: draft => ({
    id: createId('todo'),
    data: { title: normalizeTitle(draft), completed: false },
  }),
  target: todoModel.create,
});

sample({
  clock: todoModel.create,
  target: $draft.reinit,
});

sample({
  clock: todoRemoved,
  target: todoModel.delete,
});

// Lenses address existing instances declaratively: no ids, no manual loops.
// Every `.target()` / `.delete()` call creates a new unit, so lenses are
// materialized once at module level.
export const todoLenses = {
  all: todoModel.lens,
  active: todoModel.lens.where(todo => !todo.completed),
  completed: todoModel.lens.where(todo => todo.completed),
};

sample({
  clock: allToggled,
  target: todoModel.lens.completed.target(),
});

sample({
  clock: completedCleared,
  target: todoLenses.completed.delete(),
});
