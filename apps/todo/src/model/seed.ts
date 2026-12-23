import { Subtasks, Todos } from './todos';

// A few todos to start with, so the page is not empty. They are the initial
// state of the scope, not something that happens: no event, no `allSettled`.
export const seedValues = [
  Todos.instances.seed({
    'seed-1': { title: 'Read the guide', completed: true },
    'seed-2': { title: 'Describe a model', completed: false },
    'seed-3': { title: 'Add a subtask below', completed: false },
  }),
  Subtasks.instances.seed({
    'seed-2-1': { todoId: 'seed-2', title: 'Defaults', completed: true },
    'seed-2-2': { todoId: 'seed-2', title: 'Reducers', completed: false },
  }),
];
