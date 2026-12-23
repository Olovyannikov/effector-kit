import { child, model, computed, type StateOf } from '@effector-tools/models';
import { combine, createEvent, createStore, sample } from 'effector';

export type FilterMode = 'all' | 'active' | 'completed';

export const Todos = model(
  {
    /** `null` for a root todo. */
    parentId: null as string | null,
    title: '',
    completed: false,
    editing: false,
    titleDraft: '',
  },
  {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    // Editing starts from the current title and works on a draft.
    editStarted: todo => ({ ...todo, editing: true, titleDraft: todo.title }),
    editCancelled: todo =>
      todo.editing ? { ...todo, editing: false, titleDraft: todo.title } : todo,
    draftChanged: (todo, titleDraft: string) => ({ ...todo, titleDraft }),
    // An empty title is not saved: the todo keeps the one it had.
    draftSaved: todo =>
      todo.editing
        ? {
            ...todo,
            editing: false,
            title: todo.titleDraft.trim() || todo.title,
          }
        : todo,
  },
  { name: 'tree-todos', createId: index => `todo-${index}` },
);

export type Todo = StateOf<typeof Todos>;

// Each task can own a list of tasks.
// Deleting a todo deletes its whole branch.
export const todos = child({
  parent: Todos,
  children: Todos,
  field: 'parentId',
});

export const filterModeChanged = createEvent<FilterMode>();
export const draftEdited = createEvent<string>();
/** Adds the text of the draft as a root todo. */
export const todoAdded = createEvent();
/**
 * Adds a subtask when the draft contains a title.
 */
export const subtaskAdded = createEvent<string>();
export const completedRemoved = createEvent();
export const allToggled = createEvent();

export const $filterMode = createStore<FilterMode>('all');
export const $todoDraft = createStore('');

sample({ clock: filterModeChanged, target: $filterMode });
sample({ clock: draftEdited, target: $todoDraft });

const all = Todos.instances;
const completed = all.filter(todo => todo.completed);
export const sortChanged = createEvent<boolean>();
export const $sortByTitle = createStore(false).on(
  sortChanged,
  (_, enabled) => enabled,
);
export const $rootIds = all
  .filter(todo => todo.parentId === null)
  .sortBy($sortByTitle, (a, b, enabled) =>
    enabled ? a.title.localeCompare(b.title) : 0,
  ).$ids;
/** Every todo of the tree, at any depth. */
export const $totalSize = all.$count;
export const $allCompleted = combine(
  all.$count,
  completed.$count,
  (total, done) => total > 0 && total === done,
);

sample({
  clock: [todoAdded.map(() => null), subtaskAdded],
  source: $todoDraft,
  filter: draft => draft.trim().length > 0,
  fn: (draft, parentId) => ({ payload: { parentId, title: draft.trim() } }),
  target: [all.addFx, $todoDraft.reinit],
});

sample({ clock: completedRemoved, target: completed.delete });

// Complete unfinished tasks. If every task is complete, reopen them all.
const toToggle = all.filter(
  $allCompleted,
  (todo, allDone) => todo.completed === allDone,
);
sample({
  clock: allToggled,
  source: $allCompleted,
  fn: allDone => ({ completed: !allDone }),
  target: toToggle.update,
});

export interface TodoStats {
  /** Whether the todo passes the filter. A hidden todo hides its branch. */
  visible: boolean;
  /** Subtasks at any depth. */
  subtasksTotal: number;
  /** Subtasks at any depth that are on the screen now. */
  subtasksVisible: number;
}

const isVisible = (todo: Todo, mode: FilterMode): boolean =>
  mode === 'all' || (mode === 'completed') === todo.completed;

// Numbers of a todo depend on its whole branch and on the filter: a computed
// value reads the values of the subtasks through `get`, from the leaves up.
export const $todoStats = computed(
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
