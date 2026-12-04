import { child, lens, model, type StateOf } from '@effector-tools/models';
import { combine, createEvent, createStore, sample } from 'effector';

export type FilterMode = 'all' | 'active' | 'completed';

export const Todos = model({
  name: 'tree-todos',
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
});

export type Todo = StateOf<typeof Todos>;

// A model can be a child of itself: that is a tree of any depth.
// Deleting a todo deletes its whole branch.
export const todos = child({ parent: Todos, model: Todos, key: 'parentId' });

export const filterModeChanged = createEvent<FilterMode>();
export const draftEdited = createEvent<string>();
/** Adds the text of the draft as a root todo. */
export const todoAdded = createEvent();
/** Adds the text of the draft as a subtask of the given todo. */
export const subtaskAdded = createEvent<string>();
export const completedRemoved = createEvent();
export const allToggled = createEvent();

export const $filterMode = createStore<FilterMode>('all');
export const $todoDraft = createStore('');
// Ids are never reused: the counter only grows.
export const $lastId = createStore(0);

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

const added = sample({
  clock: [todoAdded.map(() => null), subtaskAdded],
  source: { draft: $todoDraft, lastId: $lastId },
  filter: ({ draft }) => draft.trim().length > 0,
  fn: ({ draft, lastId }, parentId) => ({
    id: `todo-${lastId + 1}`,
    data: { parentId, title: draft.trim() },
  }),
});

sample({ clock: added, target: Todos.create });
sample({ clock: added, source: $lastId, fn: id => id + 1, target: $lastId });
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

const isVisible = (todo: Todo, mode: FilterMode): boolean =>
  mode === 'all' || (mode === 'completed') === todo.completed;

// Numbers of a todo depend on its whole branch and on the filter. They are
// computed for the tree in one pass, from the leaves up.
export const $stats = combine(
  Todos.$instances,
  todos.$idsByParent,
  $filterMode,
  (instances, idsByParent, mode) => {
    const stats: Record<string, TodoStats> = {};

    const visit = (id: string): TodoStats => {
      const visible = isVisible(instances[id]!, mode);
      let subtasksTotal = 0;
      let subtasksVisible = 0;

      for (const childId of idsByParent[id] ?? []) {
        const childStats = visit(childId);

        subtasksTotal += childStats.subtasksTotal + 1;
        subtasksVisible +=
          childStats.subtasksVisible + (childStats.visible ? 1 : 0);
      }

      return (stats[id] = {
        visible,
        subtasksTotal,
        subtasksVisible: visible ? subtasksVisible : 0,
      });
    };

    for (const [id, todo] of Object.entries(instances)) {
      if (todo.parentId === null) {
        visit(id);
      }
    }

    return stats;
  },
);
