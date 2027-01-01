import {
  allSettled,
  createApi,
  createEvent,
  createStore,
  fork,
  sample,
} from 'effector';
import { expect, test } from 'vitest';

import { collection, model, type Ids } from '../compat';

// pnpm --filter @effector-tools/models test todo-variants
const initial = { title: '', completed: false };
type Todo = typeof initial;
type Address = { id: Ids };
type Rename = Address & { payload: string };

const reducers = {
  toggled: (todo: Todo) => ({ ...todo, completed: !todo.completed }),
  renamed: (todo: Todo, title: string) => ({ ...todo, title }),
};

// 1. Обычный Effector внутри model. Сторы и события у каждого экземпляра свои.
const Local = model(() => {
  const toggled = createEvent();
  const renamed = createEvent<string>();
  const $completed = createStore(false).on(toggled, done => !done);
  const $title = createStore('').on(renamed, (_, title) => title);

  return { title: $title, completed: $completed, toggled, renamed };
});

// 2. Те же команды через createApi. Здесь можно переиспользовать редьюсеры.
const LocalApi = model(() => {
  const $todo = createStore(initial);

  return {
    title: $todo.map(todo => todo.title),
    completed: $todo.map(todo => todo.completed),
    ...createApi($todo, reducers),
  };
});

// 3. Одна коллекция на список. Команды доступны и через Rows.at(id).events.
const Rows = collection({ name: 'todos', defaults: initial, events: reducers });

// 4. Внешние события и sample. Работает с текущим API без events.
const List = collection({ name: 'list', defaults: initial });
const toggled = createEvent<Address>();
const renamed = createEvent<Rename>();

// batch: false сохраняет оба вызова за такт. Функция в data получает
// состояние в момент записи, включая результат предыдущего переключения.
sample({
  clock: toggled,
  batch: false,
  fn: ({ id }) => ({ id, data: reducers.toggled }),
  target: List.update,
});

sample({
  clock: renamed,
  batch: false,
  fn: ({ id, payload }) => ({ id, data: { title: payload } }),
  target: List.update,
});

// 5–6. Команды сразу при создании или в отдельном модуле.
const Short = model(initial, reducers);
const Extended = model(initial).api(reducers);

// 7. Нативный createApi на одном сторе. Каждый редьюсер получает весь словарь.
type Dictionary = Record<string, Todo>;
const $todos = createStore<Dictionary>({});
const dictionary = createApi($todos, {
  create: (rows, { id }: { id: string }) =>
    Object.hasOwn(rows, id) ? rows : { ...rows, [id]: initial },
  toggled: (rows, { id }: Address) => change(rows, id, reducers.toggled),
  renamed: (rows, { id, payload }: Rename) =>
    change(rows, id, todo => reducers.renamed(todo, payload)),
});

// Адресация, отсутствие записи и повтор id в пакете теперь на стороне приложения.
function change(rows: Dictionary, id: Ids, reduce: (todo: Todo) => Todo) {
  let next = rows;
  for (const key of new Set(typeof id === 'string' ? [id] : id)) {
    if (!Object.hasOwn(rows, key)) continue;
    if (next === rows) next = { ...rows };
    next[key] = reduce(rows[key]!);
  }
  return next;
}

// 8. Команды отдельно от коллекции. prepend преобразует каждый вызов в update.
const Tasks = collection({ name: 'tasks', defaults: initial });
const commands = {
  toggled: Tasks.update.prepend(({ id }: Address) => ({
    id,
    data: reducers.toggled,
  })),
  renamed: Tasks.update.prepend(({ id, payload }: Rename) => ({
    id,
    data: { title: payload },
  })),
};

// Один сценарий для всех вариантов. Приводим команды к общим именам и параметрам.
const examples = {
  'model + .on': Local,
  'model + createApi': LocalApi,
  'collection + events': {
    instances: { create: Rows.create, $state: Rows.$instances },
    ...Rows.events,
  },
  'collection + sample': {
    instances: { create: List.create, $state: List.$instances },
    toggled,
    renamed,
  },
  'createApi + dictionary': {
    instances: { create: dictionary.create, $state: $todos },
    toggled: dictionary.toggled,
    renamed: dictionary.renamed,
  },
  'collection + update.prepend': {
    instances: { create: Tasks.create, $state: Tasks.$instances },
    ...commands,
  },
  'model(initial, reducers)': Short,
  'model(initial).api(reducers)': Extended,
};

for (const [name, Todos] of Object.entries(examples)) {
  const create = Todos.instances.create.prepend((id: string) => ({ id }));
  const toggle = Todos.toggled.prepend((id: string) => ({ id }));
  const toggleMany = Todos.toggled.prepend((id: string[]) => ({ id }));
  const rename = Todos.renamed.prepend(([id, title]: [string, string]) => ({
    id,
    payload: title,
  }));
  const twice = createEvent<string>();
  sample({ clock: twice, target: [toggle, toggle] });

  test(name, async () => {
    const scope = fork();
    const { $state } = Todos.instances;
    await allSettled(create, { scope, params: 'a' });
    await allSettled(create, { scope, params: 'b' });
    await allSettled(rename, {
      scope,
      params: ['a', 'Milk'],
    });
    await allSettled(toggleMany, { scope, params: ['a', 'b', 'missing'] });

    const expected = {
      a: { title: 'Milk', completed: true },
      b: { title: '', completed: true },
    };
    expect(scope.getState($state)).toEqual(expected);

    // Два переключения за один такт возвращают исходное значение.
    await allSettled(twice, { scope, params: 'a' });
    expect(scope.getState($state)).toEqual(expected);
    await allSettled(toggle, { scope, params: 'a' });
    expect(scope.getState($state)).toEqual({
      a: { title: 'Milk', completed: false },
      b: expected.b,
    });
  });
}

// Переданные при объявлении команды доступны у привязки.
// У внешних команд на update.prepend привязку приходится создавать отдельно.
test('команды для выбранного id', async () => {
  const $selected = createStore('a');
  const select = createEvent<string>();
  $selected.on(select, (_, id) => id);

  const local = LocalApi.instances.at($selected);
  const short = Short.instances.at($selected);
  const scope = fork();
  const ids = [{ id: 'a' }, { id: 'b' }];
  await allSettled(LocalApi.instances.create, { scope, params: ids });
  await allSettled(Short.instances.create, { scope, params: ids });
  await allSettled(local.renamed, { scope, params: 'Milk' });
  await allSettled(short.renamed, { scope, params: 'Milk' });
  await allSettled(select, { scope, params: 'b' });
  await allSettled(local.toggled, { scope });
  await allSettled(short.toggled, { scope });

  const expected = {
    a: { title: 'Milk', completed: false },
    b: { title: '', completed: true },
  };
  expect(scope.getState(LocalApi.instances.$state)).toEqual(expected);
  expect(scope.getState(Short.instances.$state)).toEqual(expected);
  expect(scope.getState(short.instance.$state)).toEqual(expected.b);
  expect(Tasks.at('a').events).toEqual({});
});
