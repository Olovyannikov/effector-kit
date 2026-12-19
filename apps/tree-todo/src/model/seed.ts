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

// A nested document becomes a flat collection where every todo gets an id made of its
// position, and `parentId` is filled by the relation. The level of subtasks
// is described as "the same as this one", so the depth is not limited.
export const outline = normalize(Todos, {
  id: (_: InputTodo, { parentId, index }) =>
    parentId === null ? `seed-${index + 1}` : `${parentId}.${index + 1}`,
  nested: { subtasks: { relation: todos, recursive: true } },
});
