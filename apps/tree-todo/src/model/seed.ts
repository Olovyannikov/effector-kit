import { modelState, type ModelState } from '@effector-tools/models';
import { $lastId, Todos, type Todo } from './tree';

interface InputTodo {
  title: string;
  subtasks?: InputTodo[];
}

const initialTodos: InputTodo[] = [
  { title: '🖱 Double-click to edit' },
  { title: 'Effector models' },
  {
    title: 'Example task',
    subtasks: [
      { title: 'subtask #1', subtasks: [{ title: 'Foo' }, { title: 'Bar' }] },
      { title: 'subtask #2' },
    ],
  },
];

// A nested document becomes a flat dictionary: every todo gets an id and
// remembers the id of its parent.
function flatten(inputs: InputTodo[]) {
  const instances: Record<string, Todo> = {};
  let lastId = 0;

  const visit = (items: InputTodo[], parentId: string | null) => {
    for (const { title, subtasks = [] } of items) {
      const id = `todo-${(lastId += 1)}`;

      instances[id] = { ...Todos.defaults, parentId, title };
      visit(subtasks, id);
    }
  };

  visit(inputs, null);

  return { instances, lastId };
}

const seed = flatten(initialTodos);

/** Values for `fork({ values })`: the tree the application starts with. */
export const seedValues: [
  [typeof Todos.$state, ModelState<Todo>],
  [typeof $lastId, number],
] = [
  [Todos.$state, modelState(seed.instances)],
  [$lastId, seed.lastId],
];
