import { normalize } from '@effector-tools/models';
import { Todos, todos } from './tree';

export interface InputTodo {
  title: string;
  subtasks?: InputTodo[];
}

/** The tree the application starts with. */
export const initialTodos: InputTodo[] = [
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

// Each level reuses the same positional id function. The relation supplies parentId.
export const outline = normalize(Todos, {
  id: (_: InputTodo, { parentId, index }) =>
    parentId === null ? `seed-${index + 1}` : `${parentId}.${index + 1}`,
  nested: { subtasks: { relation: todos, recursive: true } },
});
