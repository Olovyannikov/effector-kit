# Переход с `@effector-kit/models`

Страница сопоставляет понятия `@effector-kit/models` и
[моделей](./models) и [коллекций](./collections). Все фрагменты взяты из
[примеров](./examples): каждое приложение существует в обеих версиях с
одинаковым интерфейсом и одним и тем же UI-тестом.

## Главное отличие

В `@effector-kit/models` экземпляр — это небольшой **граф**: `fn` объявляет
сторы, события и `sample`, а рантайм выполняет их для каждого экземпляра.

[Модель](./models#setup) сохраняет эту форму: `fn` со сторами, событиями и
`sample` становится функцией, переданной в `model`, и у каждого экземпляра
свои юниты. Дальше эта страница сопоставляет старый API с
[коллекциями](./collections), где форма меняется сильнее всего.

В коллекции экземпляр — это **данные**, а событие экземпляра —
**редьюсер**. Всё, что не является чистым обновлением одного экземпляра, —
эффекты, реакции на другие юниты, производные данные — пишется снаружи
обычным Effector.

| `@effector-kit/models`                 | Коллекция                                            |
| -------------------------------------- | ---------------------------------------------------- |
| `contract` + `define.store`            | `defaults`                                           |
| события и `sample` внутри `fn`       | `events` — редьюсеры                                  |
| производные сторы внутри `fn`             | `map` / `combine` по `$instances` или селектор хука |
| `model.lens...target()`                | событие экземпляра с одним id или списком, либо `update` |
| `model.lens.where(...).delete()`       | `sample` из `$instances` в `delete`               |
| `child(model)` внутри `fn`             | `child({ parent, children, key })` — поле с id родителя |
| `ref(model)` внутри `fn`               | поле с id + `ref({ from, field, to })`        |
| `union` + `lens.match`                 | `union` + по одному `update` на вид                      |
| алиасы | `model.alias` / `model.unalias` или `rename`, если id просто меняется |
| `useModel(model, lens)`                | `useInstanceIds` / `useInstance`                     |
| `useModel(model, { id, retain })`      | `upsert` по событию приложения + `useInstance`     |
| эффекты и побочная логика внутри `fn`     | вне модели                                    |

Ближе всего к `fn` экспериментальная
[модель с интерфейсом](./models#setup) — `model(() => { ... })`: сторы,
события, эффекты и `sample` в одной функции и свои юниты у каждого
экземпляра. Она подходит для десятков и сотен экземпляров; для больших
коллекций пользуйтесь таблицей выше.

## Модель

::: code-group

```ts [@effector-kit/models]
const todoModel = model({
  contract: contract({
    title: define.store(define.schema<TString>(), ''),
    completed: define.store(define.schema<TBoolean>(), false),
  })(),
  fn: ({ title, completed }) => {
    const toggled = createEvent();

    sample({
      clock: toggled,
      source: completed,
      fn: value => !value,
      target: completed,
    });

    return { title, completed, toggled };
  },
});
```

```ts [Коллекция]
const Todos = collection({
  name: 'todos',
  defaults: { title: '', completed: false },
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
  },
});
```

:::

`name` обязателен: из него получается sid состояния модели, поэтому
коллекция сериализуется и засевается как любой стор.

## Массовые действия

Линза декларативно выбирала экземпляры. В коллекции событие
экземпляра принимает список id, а выборка — это обычное чтение `$instances`.

::: code-group

```ts [@effector-kit/models]
sample({
  clock: allToggled,
  target: todoModel.lens.completed.target(),
});

sample({
  clock: completedCleared,
  target: todoModel.lens.where(todo => todo.completed).delete(),
});
```

```ts [Коллекция]
sample({
  clock: allToggled,
  source: Todos.$ids,
  fn: (ids, completed) => ({ id: ids, payload: completed }),
  target: Todos.events.completedSet,
});

sample({
  clock: completedCleared,
  source: Todos.$instances,
  fn: todos =>
    Object.entries(todos)
      .filter(([, todo]) => todo.completed)
      .map(([id]) => id),
  target: Todos.delete,
});
```

:::

## Дети

Дочерняя коллекция жила внутри экземпляра родителя. Теперь ребёнок —
экземпляр собственной модели, который хранит id своего родителя.

::: code-group

```ts [@effector-kit/models]
const todoModel = model({
  contract: todoContract,
  fn: ({ title, completed }) => {
    const subtasks = child(subtaskModel);
    const subtaskAdded = createEvent<string>();

    sample({
      clock: subtaskAdded,
      fn: value => ({
        id: createId('subtask'),
        data: { title: value, completed: false },
      }),
      target: subtasks.create,
    });

    return { title, completed, subtasks, subtaskAdded };
  },
});
```

```ts [Коллекция]
const Subtasks = collection({
  name: 'subtasks',
  defaults: { todoId: '', title: '', completed: false },
});

const subtasks = child({ parent: Todos, children: Subtasks, key: 'todoId' });

sample({
  clock: subtaskAdded,
  source: $lastSubtaskId,
  fn: (lastId, { todoId, title }) => ({
    id: `subtask-${lastId + 1}`,
    data: { todoId, title },
  }),
  target: Subtasks.create,
});
```

:::

Удаление родителя удаляет детей в обеих версиях. В отличие от старого
`child`, модель может быть [ребёнком самой себя](./collections#child) —
получается дерево.

## Ссылки и объединения

`ref` был отслеживаемой выборкой внутри родителя. Теперь это поле с id, а
связь поддерживает его согласованность.

::: code-group

```ts [@effector-kit/models]
const bookingModel = model({
  contract: bookingContract,
  fn: ({ route }) => {
    const passengers = ref(union({ adult: adultModel, child: childModel }));

    sample({
      clock: documentsCleared,
      fn: () => '',
      target: passengers.lens.match({
        adult: adult => adult.passport.target(),
        child: child => child.birthCertificate.target(),
      }),
    });

    return { route, passengers };
  },
});
```

```ts [Коллекция]
const passengers = union({ adult: Adults, child: Children });

const Bookings = collection({
  name: 'bookings',
  defaults: { route: '', passengers: [] as PassengerRef[] },
});

ref({ from: Bookings, field: 'passengers', to: passengers });

sample({
  clock: documentsCleared,
  source: $booking,
  fn: booking => ({
    id: idsOf(booking?.passengers ?? [], 'adult'),
    data: { passport: '' },
  }),
  target: Adults.update,
});
```

:::

`lens.match` превращается в один `update` на вид: каждый вид — отдельная
модель со своими полями.

## Экземпляр, привязанный к экрану

`useModel(model, { id, retain: true })` создавал экземпляр при монтировании
компонента. В коллекции экземпляр создаётся событием приложения, а
компонент его только читает.

::: code-group

```tsx [@effector-kit/models]
function Menu({ restaurant }: { restaurant: Restaurant }) {
  const order = useModel(orderModel, {
    id: restaurant.id,
    data: { restaurant: restaurant.id },
    retain: true,
  });

  return <Lines lines={order.lines} />;
}
```

```tsx [Коллекция]
// model: `upsert` keeps an existing order and creates a missing one
sample({
  clock: restaurantOpened,
  fn: restaurant => ({ id: restaurant, data: { restaurant } }),
  target: Orders.upsert,
});

// view
function Menu({ restaurant }: { restaurant: Restaurant }) {
  const lineIds = useChildIds(orderLines, restaurant.id);

  return lineIds.map(id => <Line key={id} id={id} />);
}
```

:::

## React

`useModel` возвращал развёрнутую сущность: значения и хендлеры `onXxx` в
одном объекте. У коллекции хуки раздельные, и компонент подписан
ровно на то, что читает.

Имя осталось у [модели](./models#setup-component): `useModel(Model, id)`
отдаёт один экземпляр — значения его сторов и его события под их
собственными именами, без префикса `on`. Он принимает только id: ни линзы, ни
`retain`, и экземпляр он никогда не создаёт — для id не из модели он `null`.

::: code-group

```tsx [@effector-kit/models]
function TodoList() {
  const todos = useModel(todoModel, todoModel.lens);

  return todos.map(todo => (
    <label key={todo.id}>
      <input
        type="checkbox"
        checked={todo.completed}
        onChange={() => todo.onToggled()}
      />
      {todo.title}
    </label>
  ));
}
```

```tsx [Коллекция]
function TodoList() {
  return useInstanceIds(Todos).map(id => <TodoItem key={id} id={id} />);
}

function TodoItem({ id }: { id: string }) {
  const { state: todo, events } = useCollection(Todos, id);

  if (!todo) return null;

  return (
    <label>
      <input
        type="checkbox"
        checked={todo.completed}
        onChange={() => events.toggled()}
      />
      {todo.title}
    </label>
  );
}
```

:::

## Чему нет прямого соответствия

- **Эффекты и реакции внутри экземпляра** — в коллекции. В
  [модели с интерфейсом](./models#setup) они остаются внутри. `sample` внутри `fn`, реагирующий
  на внешний юнит, или эффект, результат которого попадает в экземпляр,
  переезжают наружу: вызывайте эффект с id в параметрах и записывайте
  результат событием экземпляра.
- **`component(...)`.** Конструктора «модель плюс представление» нет:
  представление — обычный компонент, использующий хуки.
