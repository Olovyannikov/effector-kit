import {
  child,
  collection,
  computed,
  lens,
  type StateOf,
} from '@effector-tools/models';
import { combine, createEvent, createStore, sample } from 'effector';

export type FilterMode = 'all' | 'active' | 'completed';

export const Todos = collection({
  name: 'tree-todos',
  createId: index => `todo-${index}`,
  defaults: {
    /** `null` for a root todo. */
    parentId: null as string | null,
    title: '',
    completed: false,
    editing: false,
    titleDraft: '',
  },
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    // Editing starts from the current title and works on a draft.
    editStarted: todo => ({ ...todo, editing: true, titleDraft: todo.title }),
    // A todo that never got a title was only a place to type: it goes away.
    editCancelled: todo =>
      !todo.editing
        ? todo
        : todo.title === ''
          ? null
          : { ...todo, editing: false, titleDraft: todo.title },
    draftChanged: (todo, titleDraft: string) => ({ ...todo, titleDraft }),
    // An empty title is not saved: the todo keeps the one it had, and a todo
    // without a title is deleted — `null` from a reducer.
    draftSaved: todo => {
      if (!todo.editing) {
        return todo;
      }

      const title = todo.titleDraft.trim() || todo.title;

      return title === '' ? null : { ...todo, editing: false, title };
    },
  },
});

export type Todo = StateOf<typeof Todos>;

// A model can be a child of itself: that is a tree of any depth.
// Deleting a todo deletes its whole branch.
export const todos = child({ parent: Todos, children: Todos, key: 'parentId' });

export const filterModeChanged = createEvent<FilterMode>();
export const draftEdited = createEvent<string>();
/** Adds the text of the draft as a root todo. */
export const todoAdded = createEvent();
/**
 * Adds the text of the draft as a subtask of the given todo. With an empty
 * draft the subtask appears empty and ready to type in.
 */
export const subtaskAdded = createEvent<string>();
export const completedRemoved = createEvent();
export const allToggled = createEvent();

export const $filterMode = createStore<FilterMode>('all');
export const $todoDraft = createStore('');

sample({ clock: filterModeChanged, target: $filterMode });
sample({ clock: draftEdited, target: $todoDraft });

const all = lens(Todos);
const completed = all.where(todo => todo.completed);

export const $rootIds = all.where(todo => todo.parentId === null).$ids;
/** Every todo of the tree, at any depth. */
export const $totalSize = all.$count;
export const $allCompleted = combine(
  all.$count,
  completed.$count,
  (total, done) => total > 0 && total === done,
);

// The model gives a new todo its id itself: `add` takes only the data.
const added = sample({
  clock: [todoAdded.map(() => null), subtaskAdded],
  source: $todoDraft,
  filter: draft => draft.trim().length > 0,
  fn: (draft, parentId) => ({ parentId, title: draft.trim() }),
});

// "+" with nothing typed above: the subtask opens for editing in its place.
// Left without a title, it is deleted when the editing ends.
sample({
  clock: subtaskAdded,
  source: $todoDraft,
  filter: draft => draft.trim().length === 0,
  fn: (_, parentId) => ({ parentId, editing: true }),
  target: Todos.add,
});

sample({ clock: added, target: Todos.add });
sample({ clock: added, target: $todoDraft.reinit });

// Completed todos go together with their branches: `child` cascades.
sample({ clock: completedRemoved, target: completed.delete });

// As in TodoMVC: complete everything, or — when everything is completed —
// make everything active again. A lens on a field writes to every todo.
sample({
  clock: allToggled,
  source: $allCompleted,
  fn: allCompleted => !allCompleted,
  target: all.field('completed').set,
});

export interface TodoStats {
  /** Whether the todo passes the filter. A hidden todo hides its branch. */
  visible: boolean;
  /** Subtasks at any depth. */
  subtasksTotal: number;
  /** Subtasks at any depth that are on the screen now. */
  subtasksVisible: number;
}

// A todo being edited stays on the screen whatever the filter is: a subtask
// that has just been added must not disappear from under the cursor.
const isVisible = (todo: Todo, mode: FilterMode): boolean =>
  mode === 'all' || todo.editing || (mode === 'completed') === todo.completed;

// Numbers of a todo depend on its whole branch and on the filter: a computed
// value reads the values of the subtasks through `get`, from the leaves up.
export const todoStats = computed(
  Todos,
  { idsByParent: todos.$idsByParent, mode: $filterMode },
  (todo, { idsByParent, mode }, id, get): TodoStats => {
    const visible = isVisible(todo, mode);
    let subtasksTotal = 0;
    let subtasksVisible = 0;

    for (const subtaskId of idsByParent[id] ?? []) {
      const subtask = get(subtaskId);

      if (subtask !== undefined) {
        subtasksTotal += subtask.subtasksTotal + 1;
        subtasksVisible += subtask.subtasksVisible + (subtask.visible ? 1 : 0);
      }
    }

    return {
      visible,
      subtasksTotal,
      subtasksVisible: visible ? subtasksVisible : 0,
    };
  },
);
