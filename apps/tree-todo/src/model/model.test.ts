import { allSettled, fork, type Scope } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $allCompleted,
  $rootIds,
  $todoDraft,
  $totalSize,
  allToggled,
  completedRemoved,
  draftEdited,
  filterModeChanged,
  seedValues,
  subtaskAdded,
  todoAdded,
  Todos,
  todoStats,
  todos,
} from './index';

// todo-1  🖱 Double-click to edit
// todo-2  Effector models
// todo-3  Example task
//   todo-4  subtask #1
//     todo-5  Foo
//     todo-6  Bar
//   todo-7  subtask #2
const seeded = () => fork({ values: seedValues });

const titles = (scope: Scope) =>
  scope
    .getState(Todos.$ids)
    .map(id => scope.getState(Todos.$instances)[id]!.title);
const toggle = (scope: Scope, id: string) =>
  allSettled(Todos.events.toggled, { scope, params: { id } });
const add = async (scope: Scope, title: string, parentId?: string) => {
  await allSettled(draftEdited, { scope, params: title });

  return parentId === undefined
    ? allSettled(todoAdded, { scope })
    : allSettled(subtaskAdded, { scope, params: parentId });
};

describe('дерево', () => {
  test('начальное дерево: корни, ветки и общее число задач', () => {
    const scope = seeded();

    expect(scope.getState($rootIds)).toEqual(['todo-1', 'todo-2', 'todo-3']);
    expect(scope.getState(todos.$idsByParent)).toEqual({
      'todo-3': ['todo-4', 'todo-7'],
      'todo-4': ['todo-5', 'todo-6'],
    });
    expect(scope.getState($totalSize)).toBe(7);
  });

  test('задача и подзадача добавляются из черновика; пустой черновик ничего не добавляет', async () => {
    const scope = seeded();

    await add(scope, '  Root  ');
    await add(scope, 'Leaf', 'todo-5');
    await add(scope, '   ');

    const instances = scope.getState(Todos.$instances);
    expect(instances['todo-8']).toMatchObject({
      parentId: null,
      title: 'Root',
    });
    expect(instances['todo-9']).toMatchObject({
      parentId: 'todo-5',
      title: 'Leaf',
    });
    expect(scope.getState($totalSize)).toBe(9);
    expect(scope.getState($todoDraft)).toBe('   ');
  });

  test('удаление задачи удаляет всю её ветку', async () => {
    const scope = seeded();

    await allSettled(Todos.delete, { scope, params: 'todo-4' });

    expect(scope.getState(Todos.$ids)).toEqual([
      'todo-1',
      'todo-2',
      'todo-3',
      'todo-7',
    ]);
  });

  test('«Clear completed» убирает выполненные вместе с ветками, на любой глубине', async () => {
    const scope = seeded();
    await toggle(scope, 'todo-4');
    await toggle(scope, 'todo-2');

    await allSettled(completedRemoved, { scope });

    expect(titles(scope)).toEqual([
      '🖱 Double-click to edit',
      'Example task',
      'subtask #2',
    ]);
  });

  test('id не используются повторно', async () => {
    const scope = seeded();
    await allSettled(Todos.delete, { scope, params: 'todo-7' });

    await add(scope, 'New');

    expect(scope.getState(Todos.$ids).at(-1)).toBe('todo-8');
  });
});

describe('отметить все', () => {
  test('выполняет все задачи, а когда выполнены все — возвращает в работу', async () => {
    const scope = seeded();
    await toggle(scope, 'todo-5');

    await allSettled(allToggled, { scope });
    expect(scope.getState($allCompleted)).toBe(true);

    await allSettled(allToggled, { scope });
    expect(
      Object.values(scope.getState(Todos.$instances)).some(
        todo => todo.completed,
      ),
    ).toBe(false);
  });
});

describe('редактирование', () => {
  const edit = (scope: Scope, payload: string) =>
    allSettled(Todos.events.draftChanged, {
      scope,
      params: { id: 'todo-2', payload },
    });
  const event = (
    scope: Scope,
    name: 'editStarted' | 'editCancelled' | 'draftSaved',
  ) => allSettled(Todos.events[name], { scope, params: { id: 'todo-2' } });
  const todo = (scope: Scope) => scope.getState(Todos.$instances)['todo-2']!;

  test('черновик начинается с заголовка и сохраняется без пробелов по краям', async () => {
    const scope = seeded();

    await event(scope, 'editStarted');
    expect(todo(scope)).toMatchObject({
      editing: true,
      titleDraft: 'Effector models',
    });

    await edit(scope, '  Models  ');
    await event(scope, 'draftSaved');

    expect(todo(scope)).toMatchObject({ editing: false, title: 'Models' });
  });

  test('отмена возвращает прежний заголовок', async () => {
    const scope = seeded();
    await event(scope, 'editStarted');
    await edit(scope, 'Other');

    await event(scope, 'editCancelled');

    expect(todo(scope)).toMatchObject({
      editing: false,
      title: 'Effector models',
      titleDraft: 'Effector models',
    });
  });

  test('пустой заголовок не сохраняется', async () => {
    const scope = seeded();
    await event(scope, 'editStarted');
    await edit(scope, '   ');

    await event(scope, 'draftSaved');

    expect(todo(scope).title).toBe('Effector models');
  });

  test('сохранение вне редактирования ничего не меняет', async () => {
    const scope = seeded();
    const before = todo(scope);

    await event(scope, 'draftSaved');

    expect(todo(scope)).toBe(before);
  });
});

describe('фильтр и счётчики подзадач', () => {
  test('без фильтра показаны все подзадачи любой глубины', () => {
    const scope = seeded();

    expect(scope.getState(todoStats.$instances)['todo-3']).toEqual({
      visible: true,
      subtasksTotal: 4,
      subtasksVisible: 4,
    });
    expect(scope.getState(todoStats.$instances)['todo-4']).toMatchObject({
      subtasksTotal: 2,
      subtasksVisible: 2,
    });
  });

  test('скрытая задача скрывает свою ветку', async () => {
    const scope = seeded();
    await toggle(scope, 'todo-4');

    await allSettled(filterModeChanged, { scope, params: 'active' });

    const stats = scope.getState(todoStats.$instances);
    // subtask #1 выполнена и скрыта вместе с Foo и Bar: видна только subtask #2.
    expect(stats['todo-4']).toEqual({
      visible: false,
      subtasksTotal: 2,
      subtasksVisible: 0,
    });
    expect(stats['todo-3']).toEqual({
      visible: true,
      subtasksTotal: 4,
      subtasksVisible: 1,
    });

    await allSettled(filterModeChanged, { scope, params: 'completed' });
    expect(scope.getState(todoStats.$instances)['todo-3']?.visible).toBe(false);
  });
});
