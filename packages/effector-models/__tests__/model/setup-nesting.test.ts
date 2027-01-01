import {
  allSettled,
  createEffect,
  createEvent,
  createStore,
  fork,
  sample,
  serialize,
} from 'effector';
import { expect, test } from 'vitest';

import { model } from '../../lib/legacy';

// Вложенность: у каждого уровня своя логика, описанная на своём уровне.
const stopped: string[] = [];

const Subtask = model(({ id: key, deleted: removed }) => {
  const toggle = createEvent();
  const rename = createEvent<string>();
  const $title = createStore('', { sid: 'title' }).on(rename, (_, t) => t);
  const $done = createStore(false, { sid: 'done' }).on(toggle, done => !done);
  const stopFx = createEffect(() => {
    stopped.push(`subtask:${key}`);
  });

  sample({ clock: removed, target: stopFx });

  return { title: $title, done: $done, toggle, rename };
});

const Todo = model(({ deleted: removed }) => {
  const rename = createEvent<string>();
  const subtaskAdded = createEvent<string>();
  const subtaskToggled = createEvent<string>();
  const $title = createStore('', { sid: 'title' }).on(rename, (_, t) => t);

  // Коллекция подзадач — своя у каждой задачи.
  const subtasks = Subtask.keyed('subtasks');

  sample({ clock: subtaskAdded, target: subtasks.create });
  sample({
    clock: subtaskToggled,
    fn: key => ({ id: key }),
    target: subtasks.events.toggle,
  });
  // Задачу убирают — её подзадачи уходят вместе с ней.
  sample({ clock: removed, source: subtasks.$ids, target: subtasks.delete });

  // Значение над вложенной коллекцией — логика уровня задачи.
  const $progress = subtasks.$instances.map(items => {
    const all = Object.values(items);

    return { done: all.filter(item => item.done).length, total: all.length };
  });

  return {
    title: $title,
    progress: $progress,
    rename,
    subtaskAdded,
    subtaskToggled,
    subtasks,
  };
});

test('вложенная коллекция: у каждого родителя своя, логика на своём уровне', async () => {
  const Todos = Todo.keyed('nest-todos');
  const scope = fork();

  await allSettled(Todos.create, { scope, params: ['a', 'b'] });
  await allSettled(Todos.events.subtaskAdded, {
    scope,
    params: [
      { id: 'a', payload: 's1' },
      { id: 'b', payload: 's1' },
    ],
  });
  await allSettled(Todos.events.subtaskAdded, {
    scope,
    params: { id: 'a', payload: 's2' },
  });
  // Подзадача адресуется из статического графа через событие родителя.
  await allSettled(Todos.events.subtaskToggled, {
    scope,
    params: { id: 'a', payload: 's1' },
  });

  const a = Todos.instance('a');
  const b = Todos.instance('b');

  expect(scope.getState(a.subtasks.$ids)).toEqual(['s1', 's2']);
  expect(scope.getState(b.subtasks.$ids)).toEqual(['s1']);
  // Одинаковые ключи у разных родителей — разные экземпляры.
  expect(scope.getState(a.subtasks.instance('s1').done)).toBe(true);
  expect(scope.getState(b.subtasks.instance('s1').done)).toBe(false);

  // Сводное значение родителя и его место в своде коллекции.
  expect(scope.getState(Todos.$instances)).toEqual({
    a: { title: '', progress: { done: 1, total: 2 } },
    b: { title: '', progress: { done: 0, total: 1 } },
  });

  // Компонент подзадачи вызывает её юниты напрямую.
  await allSettled(b.subtasks.instance('s1').toggle, { scope });
  expect(scope.getState(b.progress)).toEqual({ done: 1, total: 1 });
});

test('вложенная коллекция: удаление родителя доходит до детей, состояние сериализуется', async () => {
  const Todos = Todo.keyed('nest-todos-life');
  const scope = fork();

  await allSettled(Todos.create, { scope, params: 'a' });
  await allSettled(Todos.events.rename, {
    scope,
    params: { id: 'a', payload: 'Ship' },
  });
  await allSettled(Todos.events.subtaskAdded, {
    scope,
    params: { id: 'a', payload: 's1' },
  });
  await allSettled(Todos.instance('a').subtasks.events.rename, {
    scope,
    params: { id: 's1', payload: 'Docs' },
  });
  await allSettled(Todos.events.subtaskToggled, {
    scope,
    params: { id: 'a', payload: 's1' },
  });

  const data = serialize(scope);

  // В sid вложенного экземпляра входит ключ родителя.
  expect(Object.keys(data).sort()).toEqual([
    'effector-models:nest-todos-life:a|effector-models:subtasks:ids',
    'effector-models:nest-todos-life:a|effector-models:subtasks:instances',
    'effector-models:nest-todos-life:a|effector-models:subtasks:s1|done',
    'effector-models:nest-todos-life:a|effector-models:subtasks:s1|title',
    'effector-models:nest-todos-life:a|title',
    'effector-models:nest-todos-life:ids',
    'effector-models:nest-todos-life:instances',
  ]);

  const hydrated = fork({ values: data });
  const a = Todos.instance('a');

  expect(hydrated.getState(a.title)).toBe('Ship');
  expect(hydrated.getState(a.subtasks.$ids)).toEqual(['s1']);
  expect(hydrated.getState(a.subtasks.instance('s1').title)).toBe('Docs');
  expect(hydrated.getState(a.progress)).toEqual({ done: 1, total: 1 });

  stopped.length = 0;
  await allSettled(Todos.delete, { scope, params: 'a' });

  // Подзадача узнала об удалении до того, как юниты родителя были уничтожены.
  expect(stopped).toEqual(['subtask:s1']);
  expect(scope.getState(Todos.$instances)).toEqual({});
});

test('вложенная коллекция: одинаковые ключи у разных родителей не смешиваются при гидрации', async () => {
  const Todos = Todo.keyed('nest-todos-sids');
  const scope = fork();

  await allSettled(Todos.create, { scope, params: ['a', 'b'] });
  await allSettled(Todos.events.subtaskAdded, {
    scope,
    params: [
      { id: 'a', payload: 's1' },
      { id: 'b', payload: 's1' },
    ],
  });
  await allSettled(Todos.events.subtaskToggled, {
    scope,
    params: { id: 'a', payload: 's1' },
  });

  const hydrated = fork({ values: serialize(scope) });

  expect(
    hydrated.getState(Todos.instance('a').subtasks.instance('s1').done),
  ).toBe(true);
  expect(
    hydrated.getState(Todos.instance('b').subtasks.instance('s1').done),
  ).toBe(false);
});

test('destroy родителя уничтожает и юниты вложенных экземпляров', async () => {
  const pinged: string[] = [];
  const pingAll = createEvent();
  const Leaf = model(({ id: key }) => {
    const pingFx = createEffect(() => {
      pinged.push(`leaf:${key}`);
    });

    sample({ clock: pingAll, target: pingFx });

    return {};
  });
  const Branches = model(() => {
    const leafAdded = createEvent<string>();
    const leaves = Leaf.keyed('leaves');

    sample({ clock: leafAdded, target: leaves.create });

    return { leafAdded };
  }).keyed('nest-destroy');
  const scope = fork();

  await allSettled(Branches.create, { scope, params: ['a', 'b'] });
  await allSettled(Branches.events.leafAdded, {
    scope,
    params: [
      { id: 'a', payload: 'x' },
      { id: 'b', payload: 'y' },
    ],
  });
  await allSettled(pingAll, { scope });
  expect(pinged.sort()).toEqual(['leaf:x', 'leaf:y']);

  Branches.destroy('a');
  pinged.length = 0;
  await allSettled(pingAll, { scope });
  expect(pinged).toEqual(['leaf:y']);
});
