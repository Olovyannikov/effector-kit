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
  initialTodos,
  outline,
  subtaskAdded,
  todoAdded,
  todos,
  Todos,
  $todoStats,
  sortChanged,
} from './index';

// seed-1  🖱 Double-click to edit
// seed-2  Effector models
// seed-3  Example task
//   seed-3.1  subtask #1
//     seed-3.1.1  Foo
//     seed-3.1.2  Bar
//   seed-3.2  subtask #2
const seeded = async () => {
  const scope = fork();

  await allSettled(outline.set, { scope, params: initialTodos });

  return scope;
};

const titles = (scope: Scope) =>
  scope.getState(Todos.instances.$items).map(todo => todo.title);
const toggle = (scope: Scope, id: string) =>
  allSettled(Todos.toggled, { scope, params: { id } });
const add = async (scope: Scope, title: string, parentId?: string) => {
  await allSettled(draftEdited, { scope, params: title });

  return parentId === undefined
    ? allSettled(todoAdded, { scope })
    : allSettled(subtaskAdded, { scope, params: parentId });
};

describe('дерево', () => {
  test('начальное дерево: корни, ветки и общее число задач', async () => {
    const scope = await seeded();

    expect(scope.getState($rootIds)).toEqual(['seed-1', 'seed-2', 'seed-3']);
    expect(scope.getState(todos.$idsByParent)).toEqual({
      'seed-3': ['seed-3.1', 'seed-3.2'],
      'seed-3.1': ['seed-3.1.1', 'seed-3.1.2'],
    });
    expect(scope.getState($totalSize)).toBe(7);
  });

  test('задача и подзадача добавляются из черновика; пустой черновик ничего не добавляет', async () => {
    const scope = await seeded();

    await add(scope, '  Root  ');
    await add(scope, 'Leaf', 'seed-3.1.1');
    await add(scope, '   ');

    const instances = scope.getState(Todos.instances.$state);
    expect(instances['todo-1']).toMatchObject({
      parentId: null,
      title: 'Root',
    });
    expect(instances['todo-2']).toMatchObject({
      parentId: 'seed-3.1.1',
      title: 'Leaf',
    });
    expect(scope.getState($totalSize)).toBe(9);
    expect(scope.getState($todoDraft)).toBe('   ');
  });

  test('удаление задачи удаляет всю её ветку', async () => {
    const scope = await seeded();

    await allSettled(Todos.instances.delete, { scope, params: 'seed-3.1' });

    expect(scope.getState(Todos.instances.$ids)).toEqual([
      'seed-1',
      'seed-2',
      'seed-3',
      'seed-3.2',
    ]);
  });

  test('«Clear completed» убирает выполненные вместе с ветками, на любой глубине', async () => {
    const scope = await seeded();
    await toggle(scope, 'seed-3.1');
    await toggle(scope, 'seed-2');

    await allSettled(completedRemoved, { scope });

    expect(titles(scope)).toEqual([
      '🖱 Double-click to edit',
      'Example task',
      'subtask #2',
    ]);
  });

  test('id не используются повторно', async () => {
    const scope = await seeded();
    await add(scope, 'First');
    await allSettled(Todos.instances.delete, { scope, params: 'todo-1' });

    await add(scope, 'Second');

    expect(scope.getState(Todos.instances.$ids).at(-1)).toBe('todo-2');
  });
});

describe('отметить все', () => {
  test('выполняет все задачи, а когда выполнены все — возвращает в работу', async () => {
    const scope = await seeded();
    await toggle(scope, 'seed-3.1.1');

    await allSettled(allToggled, { scope });
    expect(scope.getState($allCompleted)).toBe(true);

    await allSettled(allToggled, { scope });
    expect(
      Object.values(scope.getState(Todos.instances.$state)).some(
        todo => todo.completed,
      ),
    ).toBe(false);
  });
});

describe('редактирование', () => {
  const edit = (scope: Scope, payload: string) =>
    allSettled(Todos.draftChanged, {
      scope,
      params: { id: 'seed-2', payload },
    });
  const event = (
    scope: Scope,
    name: 'editStarted' | 'editCancelled' | 'draftSaved',
  ) => allSettled(Todos[name], { scope, params: { id: 'seed-2' } });
  const todo = (scope: Scope) =>
    scope.getState(Todos.instances.$state)['seed-2']!;

  test('черновик начинается с заголовка и сохраняется без пробелов по краям', async () => {
    const scope = await seeded();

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
    const scope = await seeded();
    await event(scope, 'editStarted');
    await edit(scope, 'Other');

    await event(scope, 'editCancelled');

    expect(todo(scope)).toMatchObject({
      editing: false,
      title: 'Effector models',
      titleDraft: 'Effector models',
    });
  });

  test('«+» с пустым черновиком ничего не добавляет', async () => {
    const scope = await seeded();

    await allSettled(subtaskAdded, { scope, params: 'seed-2' });

    expect(scope.getState(todos.$idsByParent)['seed-2']).toBeUndefined();
    expect(scope.getState($totalSize)).toBe(7);
  });

  test('пустой заголовок не сохраняется', async () => {
    const scope = await seeded();
    await event(scope, 'editStarted');
    await edit(scope, '   ');

    await event(scope, 'draftSaved');

    expect(todo(scope).title).toBe('Effector models');
  });

  test('сохранение вне редактирования ничего не меняет', async () => {
    const scope = await seeded();
    const before = todo(scope);

    await event(scope, 'draftSaved');

    expect(todo(scope)).toBe(before);
  });
});

describe('фильтр и счётчики подзадач', () => {
  test('без фильтра показаны все подзадачи любой глубины', async () => {
    const scope = await seeded();

    expect(scope.getState($todoStats)['seed-3']).toEqual({
      visible: true,
      subtasksTotal: 4,
      subtasksVisible: 4,
    });
    expect(scope.getState($todoStats)['seed-3.1']).toMatchObject({
      subtasksTotal: 2,
      subtasksVisible: 2,
    });
  });

  test('скрытая задача скрывает свою ветку', async () => {
    const scope = await seeded();
    await toggle(scope, 'seed-3.1');

    await allSettled(filterModeChanged, { scope, params: 'active' });

    const stats = scope.getState($todoStats);
    // subtask #1 выполнена и скрыта вместе с Foo и Bar: видна только subtask #2.
    expect(stats['seed-3.1']).toEqual({
      visible: false,
      subtasksTotal: 2,
      subtasksVisible: 0,
    });
    expect(stats['seed-3']).toEqual({
      visible: true,
      subtasksTotal: 4,
      subtasksVisible: 1,
    });

    await allSettled(filterModeChanged, { scope, params: 'completed' });
    expect(scope.getState($todoStats)['seed-3']?.visible).toBe(false);
  });
});

test('переключение листа меняет счётчики предков и сохраняет результаты соседних веток', async () => {
  const scope = await seeded();
  await allSettled(filterModeChanged, { scope, params: 'active' });
  const before = scope.getState($todoStats);
  await toggle(scope, 'seed-3.1.1');
  const after = scope.getState($todoStats);
  expect(after['seed-3.1']).toMatchObject({
    subtasksVisible: 1,
    subtasksTotal: 2,
  });
  expect(after['seed-3']).toMatchObject({
    subtasksVisible: 3,
    subtasksTotal: 4,
  });
  for (const id of ['seed-1', 'seed-2', 'seed-3.2', 'seed-3.1.2'])
    expect(after[id]).toBe(before[id]);
});

test('повторная загрузка сохраняет неизменённые задачи, удаление родителя убирает всю ветку', async () => {
  const scope = await seeded();
  const before = scope.getState(Todos.instances.$state);
  await allSettled(outline.set, { scope, params: initialTodos });
  expect(scope.getState(Todos.instances.$state)['seed-3.1.1']).toBe(
    before['seed-3.1.1'],
  );
  await allSettled(Todos.instances.delete, { scope, params: 'seed-3' });
  expect(scope.getState(todos.$idsByParent)).toEqual({});
  expect(Object.keys(scope.getState($todoStats))).toEqual(['seed-1', 'seed-2']);
});

test('сортировка корней сохраняет порядок подзадач и исходный порядок модели', async () => {
  const scope = fork();
  await allSettled(outline.set, {
    scope,
    params: [
      { title: 'Z', subtasks: [{ title: 'B' }, { title: 'A' }] },
      { title: 'A' },
    ],
  });
  const before = scope.getState(Todos.instances.$ids);
  await allSettled(sortChanged, { scope, params: true });
  expect(scope.getState($rootIds)).toEqual(['seed-2', 'seed-1']);
  expect(scope.getState(todos.$idsByParent)['seed-1']).toEqual([
    'seed-1.1',
    'seed-1.2',
  ]);
  expect(scope.getState(Todos.instances.$ids)).toBe(before);
  await allSettled(sortChanged, { scope, params: false });
  expect(scope.getState($rootIds)).toEqual(['seed-1', 'seed-2']);
});
