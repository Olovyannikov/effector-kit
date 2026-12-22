# Учебник: линзы

Линза — это способ сказать, **какие** экземпляры имеются в виду, не
перечисляя их. «Все выполненные задачи», «первая срочная», «поле `completed`
у каждой задачи» — всё это линзы. На этой странице показано, что они дают и
когда их стоит использовать.

Модель для примеров:

```ts
import { collection } from '@effector-tools/models';

export const Todos = collection({
  name: 'todos',
  defaults: { title: '', completed: false, priority: 0 },
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
  },
});
```

## Какую задачу решает линза

Чтобы удалить выполненные задачи без линзы, нужен `sample`, который читает
стор, выбирает id и передаёт их дальше:

```ts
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

Намерение — «удалить выполненные» — спрятано внутри цикла. И тот же фильтр
придётся написать ещё раз для счётчика в подвале и ещё раз для вкладки
«Выполненные».

С линзой выборка получает имя и описывается один раз:

```ts
import { collection, lens } from '@effector-tools/models';

const completed = lens(Todos).where(todo => todo.completed);

sample({ clock: completedCleared, target: completed.delete });
```

`completed` — не стор и не список. Это **описание**: «задачи, у которых
`completed` истинно». Всё остальное берётся из него.

## Чтение через линзу

Линза даёт сторы с тем, что выбрано прямо сейчас:

```ts
const all = lens(Todos);
const completed = all.where(todo => todo.completed);
const active = all.where(todo => !todo.completed);

completed.$ids; // Store<string[]>
completed.$items; // Store<Todo[]>
completed.$count; // Store<number>

export const $counters = combine({
  total: all.$count,
  completed: completed.$count,
  active: active.$count,
});
```

Они выводятся из состояния коллекции, поэтому им не нужен sid, и они переживают
гидрацию. Стор обновляется, только когда его выборка действительно меняется:
запись в задачу вне выборки не трогает `completed.$ids`.

## Запись через линзу

Линза даёт события, которые действуют на выборку:

```ts
completed.delete; // EventCallable<void>
completed.update; // EventCallable<Partial<Todo> | ((todo: Todo) => Todo)>
completed.events.toggled; // событие экземпляра для каждой выбранной задачи

// Поднять приоритет у всего, что ещё не сделано.
sample({
  clock: deadlineApproached,
  fn: () => (todo: Todo) => ({ ...todo, priority: todo.priority + 1 }),
  target: active.update,
});
```

Выборка вычисляется **в момент записи**, по текущему состоянию. Поэтому
событие линзы ставится в `target` как есть — без `source`, без списка id, и
ничего не устаревает.

## Линза на поле

До сих пор линза выбирала экземпляры. `field` сужает дальше — до одного поля
каждого из них. Это линза в исходном смысле слова: способ прочитать часть
целого и записать её обратно.

```ts
const done = lens(Todos).field('completed');

done.$values; // Store<boolean[]>
done.set; // EventCallable<boolean>
done.over; // EventCallable<(value: boolean) => boolean>

// «Отметить все»: чекбокс передаёт true или false.
sample({ clock: allToggled, target: done.set });

// Инвертировать каждую задачу.
sample({ clock: allInverted, fn: () => (value: boolean) => !value, target: done.over });
```

`set` записывает значение, `over` применяет функцию к текущему. Пара
подчиняется законам линз: что записали через `set`, то и показывает
`$values`, а запись уже стоящего значения ничего не меняет — состояние
остаётся тем же объектом.

## Композиция

Линзы сужаются шаг за шагом, и каждый шаг — снова линза:

```ts
const urgent = lens(Todos)
  .where(todo => !todo.completed)
  .where(todo => todo.priority >= 3);

const nextUp = urgent.first(); // первая срочная задача
const pinned = lens(Todos).only(['inbox', 'today']); // по id
const urgentTitles = urgent.field('title'); // поле выборки

nextUp.$items; // Store<Todo[]>, в котором ноль или один элемент
```

Порядок важен, как в любом конвейере: `where(...).first()` — «первая из
подходящих», `first().where(...)` — «первая, если она подходит».

| Шаг | Что выбирает |
| --- | --- |
| `lens(Todos)` | все экземпляры, в порядке коллекции |
| `.where(predicate)` | те, для которых условие истинно |
| `.where(source, predicate)` | то же, но условие видит и сторы источника |
| `.only(ids)` | те, чьи id перечислены |
| `.sortBy(compare)` | те же экземпляры в порядке функции сравнения |
| `.first()` / `.last()` | первый или последний из выбранных |
| `.field(key)` | одно поле каждого выбранного экземпляра |

## Условие с источником

Условие видит свою коллекцию. Чтобы отбирать по чему-то ещё — по фильтру из
интерфейса, по экземплярам другой коллекции, — передайте стор как источник.
Его значение приходит вторым аргументом:

```ts
const $filter = createStore<'all' | 'active' | 'completed'>('all');

const visible = lens(Todos).where(
  $filter,
  (todo, filter) =>
    filter === 'all' || todo.completed === (filter === 'completed'),
);

visible.$ids; // следит и за коллекцией, и за фильтром
```

Источником может быть объект со сторами, как в `combine`. Так линза
заглядывает в другую коллекцию — здесь это задачи, у которых выполнены все
подзадачи:

```ts
const finished = lens(Todos).where(
  { byTodo: subtasks.$idsByParent, items: Subtasks.$instances },
  (_, { byTodo, items }, id) => {
    const own = byTodo[id] ?? [];

    return own.length > 0 && own.every(subtask => items[subtask]?.completed);
  },
);
```

`sortBy` принимает источник так же — для порядка, выбранного в интерфейсе:
`sortBy($descending, (a, b, descending) => ...)`.

Запись работает как раньше: `visible.delete` удаляет то, что видно в момент
записи. Одно отличие идёт от природы Effector: редьюсер не может прочитать
другой стор, поэтому такая линза читает источники так же, как `sample` с
`source`. Если одно и то же событие линзы вызвано несколько раз за такт, оно
применяется один раз, с последним payload. У линз без источника этого
ограничения нет.

## Несколько записей подряд

Каждое событие линзы — редьюсер коллекции, как и её собственные команды. Записи,
запущенные из одного `sample`, применяются по очереди, и каждая видит
результат предыдущей:

```ts
// Один sample, записи подряд: каждая видит результат предыдущей.
sample({
  clock: dayFinished,
  target: [
    active.field('priority').over.prepend(() => (value: number) => value + 1),
    completed.delete.prepend(() => {}),
  ],
});
```

Effector доставляет вызовы по числу шагов до стора, поэтому у всех целей
одного `sample` должна быть одинаковая форма — здесь обе идут через
`prepend`.

## В React

Сторы и события линзы — обычные юниты:

```tsx
import { useUnit } from 'effector-react';

function Footer() {
  const { left, onClear } = useUnit({
    left: active.$count,
    onClear: completed.delete,
  });

  return (
    <footer>
      {left} left <button onClick={() => onClear()}>Clear completed</button>
    </footer>
  );
}
```

Для списка элементов рендерите `$ids`, а каждый элемент пусть подписывается
на свой экземпляр через [`useCollection`](./collections#react): линза говорит,
какие элементы показывать, а не как рисовать один.

## Тесты

```ts
test('clears completed todos', async () => {
  const scope = fork();

  await allSettled(Todos.create, {
    scope,
    params: [{ id: 'a', data: { completed: true } }, { id: 'b' }],
  });
  await allSettled(completed.delete, { scope });

  expect(scope.getState(Todos.$ids)).toEqual(['b']);
  expect(scope.getState(completed.$count)).toBe(0);
});
```

## Когда линза нужна, а когда нет

Линза оправдана, когда у выборки **есть собственный смысл**: у неё есть имя в
продукте («выполненные», «просроченные», «выбранные»), её читают в нескольких
местах или с ней что-то делают целиком.

Она не нужна, когда id уже на руках. `Todos.update({ id, data })` и
`useCollection(Todos, id)` короче и говорят ровно то, что происходит. Линза с
`only([id])` — более длинная запись того же.

Три ограничения, о которых стоит помнить:

- **Линза объявляется на уровне модуля**, как любой юнит: её сторы и события
  создаются при первом обращении.
- **Линза выбирает экземпляры одной коллекции.** Условие может заглянуть в
  другие сторы через [источник](#условие-с-источником), но «подзадачи
  выполненных задач» — это линза по подзадачам, а не по задачам.
- **`where` проходит по выборке при каждой записи в коллекция.** Для сотен
  экземпляров это незаметно; для десятков тысяч лучше индекс, который вы
  поддерживаете сами.

## Откуда идея

Линзы пришли из функционального программирования, где они решают ту же
задачу для вложенных иммутабельных данных: как назвать часть целого так,
чтобы её можно было и прочитать, и заменить. Линза — на одну часть, призма —
на часть, которой может не быть, обход — на много частей; всё вместе
называют оптиками.

`lens(Todos)` — обход по экземплярам, `where` его фильтрует, `first` сужает
до не более чем одного, `field` соединяет с линзой на поле. Теория, законы и
история того, как линзы выглядели в первой версии этой библиотеки, — в
статье [Как это устроено](./design#линзы).

## Что дальше

- [Коллекции](./collections#линзы) — справочник по `lens`
- [`apps/todo`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/todo) — список задач, в котором фильтры, счётчики, «отметить
  все» и «удалить выполненные» сделаны линзами
