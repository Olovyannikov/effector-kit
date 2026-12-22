# Рецепты

Короткие ответы на «как сделать…» для `@effector-tools/models`. Каждый
рецепт покрыт
[тестом](https://github.com/Olovyannikov/effector-kit/blob/main/packages/effector-models/__tests__/recipes.test.ts)
с тем же кодом.

Во всех примерах используется одна и та же [коллекция](./collections).

```ts
import { collection } from '@effector-tools/models';

interface TodoDto {
  id: string;
  title: string;
  completed: boolean;
}

export const Todos = collection({
  name: 'todos',
  defaults: { title: '', completed: false },
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
  },
});

// Элемент с сервера → параметр для `create`, `upsert` и `set`.
const toItems = (list: TodoDto[]) =>
  list.map(({ id, ...data }) => ({ id, data }));
```

## Загрузить список с сервера

Положите ответ в [`set`](./api#collection). Он сравнивает список с тем, что есть
в коллекции: пропавшие экземпляры удаляются, новые создаются, остальные
заменяются.

```ts
const loadTodosFx = createEffect<void, TodoDto[]>(/* ... */);

sample({ clock: loadTodosFx.doneData, fn: toItems, target: Todos.set });
```

Один и тот же запрос можно повторять сколько угодно:

- экземпляр, значения которого не поменялись, сохраняет ссылку, и его
  компонент не перерисовывается
- в `deleted` попадает только то, что действительно исчезло, поэтому
  [`ref`](./collections#ref) сохраняет ссылки на оставшиеся экземпляры, а
  [`child`](./collections#child) — их детей

Чтобы добавить страницу к уже загруженному, используйте `upsert`: он ничего
не удаляет.

### С Farfetched

Запрос [Farfetched](https://ff.effector.dev) сообщает результат в
`finished.success`:

```ts
import { createQuery } from '@farfetched/core';

const todosQuery = createQuery({
  handler: async (): Promise<TodoDto[]> => {
    const response = await fetch('/api/todos');

    return response.json();
  },
});

sample({
  clock: todosQuery.finished.success,
  fn: ({ result }) => toItems(result),
  target: Todos.set,
});
```

Держите список в коллекции и читайте его оттуда. В `todosQuery.$data` лежит тот
же ответ, но записи через коллекцию до него не доходят.

### С effector-refetch

[effector-refetch](https://olovyannikov.github.io/effector-refetch/)
оборачивает ваш собственный эффект; результат приходит в `finished.done`.
`invalidate` повторяет запрос после мутации, а `set` превращает свежий ответ
в минимальное изменение коллекции:

```ts
import { createMutation, createQuery, invalidate } from 'effector-refetch';

const todosQuery = createQuery({ effect: fetchTodosFx, cache: true });
const addTodo = createMutation({ effect: addTodoFx });

sample({
  clock: todosQuery.finished.done,
  fn: ({ result }) => toItems(result),
  target: Todos.set,
});

// После успешной мутации список загружается заново.
invalidate({ on: addTodo, refetch: todosQuery });
```

После `addTodo.mutate('Buy milk')` коллекция получает один факт `created` с
новым id; задачи, которые уже были, сохраняют ссылки.

### Вложенный ответ

Бэкенд часто возвращает детей внутри родителей: рестораны с меню, задачи с
подзадачами. `normalize` один раз описывает, как такой документ
раскладывается по коллекциям, и даёт `set` и `upsert` на весь документ:

```ts
import { child, collection, normalize } from '@effector-tools/models';

const dishes = child({ parent: Restaurants, children: Dishes, key: 'restaurant' });

const menu = normalize(Restaurants, {
  id: (restaurant: RestaurantDto) => restaurant.name,
  nested: {
    dishes: {
      relation: dishes,
      id: (dish, { parentId }) => `${parentId}/${dish.name}`,
    },
  },
});

sample({ clock: loadRestaurantsFx.doneData, target: menu.set });
```

Поле связи заполняется само, а обе коллекции записываются одним событием. Для
дерева уровень детей описывается как `recursive: true`. Подробнее — в
[справочнике по API](./api#normalize).

## Отреагировать на новые экземпляры

`created` — факт: он срабатывает на `create`, `upsert`, `set` и первую
запись при `autoCreate` и несёт только те id, которых раньше не было.
Подписывайтесь на него, а не на команды:

```ts
const loadMessagesFx = createEffect((chatIds: string[]) => {
  /* ... */
});

sample({ clock: Chats.created, target: loadMessagesFx });
```

Когда список повторно загружается через `set`, эффект получает только
появившиеся чаты.

## Сохранить изменение и откатить его при ошибке

`applied` сообщает о каждой записи события экземпляра вместе с экземплярами
до и после. Этого достаточно, чтобы отправить изменение на сервер и вернуть
старые значения, если запрос не удался:

```ts
type Change = { id: string; prev: Todo; next: Todo };

const saveTodosFx = createEffect<Change[], void>(/* ... */);

sample({
  clock: Todos.applied,
  filter: ({ action }) => action === 'toggled',
  fn: ({ changes }) => changes,
  target: saveTodosFx,
});

// Запрос не удался: возвращаем прежние значения.
sample({
  clock: saveTodosFx.fail,
  fn: ({ params }) => params.map(({ id, prev }) => ({ id, data: prev })),
  target: Todos.upsert,
});
```

Интерфейс меняется сразу и не ждёт сервера. `upsert` не даёт факта
`applied`, поэтому откат не запускает новый запрос.

Откат возвращает экземпляр целиком, каким он был до записи. Если
пользователь успел изменить его ещё раз, пока шёл запрос, это изменение тоже
пропадёт — для часто редактируемых полей отправляйте и возвращайте отдельные
поля.

Изменение, которое охватывает несколько моделей, разобрано на странице
[«Несколько моделей в одном действии»](./transactions).

## Создать до ответа сервера

Экземпляр создаётся под временным id и переезжает на id с сервера, когда
тот приходит, — через `rename` и [алиас](./collections#алиасы):

```ts
// Заметка появляется сразу, под временным id.
sample({
  clock: draftRequested,
  fn: id => ({ id, data: { title: 'New note' } }),
  target: Notes.create,
});
sample({ clock: draftRequested, fn: draftId => ({ draftId }), target: saveNoteFx });

// Сервер ответил: экземпляр переезжает на его id одним шагом, вместе со
// всем, что набрали за это время.
sample({
  clock: saveNoteFx.doneData,
  fn: ({ draftId, id }) => ({ from: draftId, to: id }),
  target: Notes.rename,
});

// Старый id продолжает работать: всё, что его хранит, читает ту же заметку.
sample({
  clock: Notes.renamed,
  fn: ({ from, to }) => ({ alias: from, id: to }),
  target: Notes.alias,
});
```

`renamed` — факт: он не срабатывает, если черновик удалили до ответа, так
что ничего не возвращается.

## Сохранить коллекцию между сессиями {#сохранить-модель-между-сессиями}

Вся коллекция — один стор с sid, `$state`, поэтому
[effector-storage](https://github.com/yumauri/effector-storage) сохраняет её
как любой другой:

```ts
import { persist } from 'effector-storage/local';

persist({ source: Todos.$state, target: Todos.restore, key: 'todos' });
```

Экземпляры, их порядок и алиасы восстанавливаются вместе. Две вещи, о
которых стоит помнить:

- восстановление записывает состояние целиком, а не командами, поэтому
  фактов нет: `created` для восстановленных экземпляров не срабатывает
- связи в этот момент не проверяются — сохраняйте и восстанавливайте
  связанные коллекции вместе либо загружайте зависимую заново

## Переставлять перетаскиванием

`move` ставит экземпляр перед другим или после него — это те два id, которые
даёт библиотека drag-and-drop:

```ts
const todoDropped = createEvent<{ id: string; overId: string }>();

sample({
  clock: todoDropped,
  fn: ({ id, overId }) => ({ id, before: overId }),
  target: Todos.move,
});
```

Для порядка, который вычисляется, а не задаётся руками, отсортируйте линзу:
`lens(Todos).sortBy(compare)`. Модель при этом не меняется.

## Фильтровать по стору

Линза принимает стор как источник, поэтому список, отфильтрованный в
интерфейсе, — это одно объявление:

```ts
const visible = lens(Todos).where(
  $filter,
  (todo, filter) =>
    filter === 'all' || todo.completed === (filter === 'completed'),
);

visible.$ids; // для списка
visible.$count; // для счётчика
sample({ clock: visibleCleared, target: visible.delete });
```

Подробнее — в [учебнике по линзам](./lenses#условие-с-источником).
