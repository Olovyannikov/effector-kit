# Коллекции

[Модель](./models) даёт каждому экземпляру свои юниты. Это вариант по
умолчанию, и его цена — память: [замеры на экземпляр](./models#ограничения). **Коллекция** —
дополнение для случая, когда экземпляры — простые данные: тысячи строк,
нормализованный ответ бэкенда. Это значения одной формы, адресуемые по id, без
юнитов на экземпляр, с редьюсерами, связями и линзами над ними. Вся коллекция —
один стор с sid, `$state`.

## Когда нужна коллекция {#when}

| Задача | Что использовать |
| --- | --- |
| Элемент со своим процессом — запросы, таймеры, автомат; десятки и сотни элементов | [модель](./models#setup) |
| Простые данные на элемент, до тысяч элементов | коллекция |
| Вложенные данные с бэкенда: рестораны с меню, задачи с подзадачами | коллекция с [`normalize`](./api#normalize) и [связями](#связи) |
| Синхронная логика экземпляра: переключить, переименовать, вычислить поле | [события экземпляра](#collection) — чистые редьюсеры |
| Единица логики, число которых известно при загрузке модулей | фабрика: обычная функция или [`@withease/factories`](https://withease.effector.dev/factories/) |

Обе формы живут рядом: в примере [«Заказ еды»](./examples#заказ-еды) меню —
коллекция, а заказ — модель.

### Коллекция вместо фабрики {#vs-factory}

Фабрика описывает кусок графа один раз и естественно вкладывается:

```ts
const createSubmission = () => {
  const submit = createEvent<string>();
  const reset = createEvent<string>();
  const $submitted = createStore(false);
  const submitFx = createEffect((id: string) => {});
  const unsubmitFx = createEffect((id: string) => {});

  sample({ clock: submit, target: submitFx });
  sample({ clock: reset, target: unsubmitFx });
  $submitted.on(submitFx.done, () => true).on(unsubmitFx.done, () => false);

  return { $submitted, submit, reset };
};
```

Для коллекции та же логика пишется один раз, вне экземпляров, и адресуется
по id. Состояние — поле, а эффекты принимают id:

```ts
const Items = collection({ name: 'items', defaults: { submitted: false } });

sample({ clock: submit, target: submitFx });
sample({ clock: reset, target: unsubmitFx });
sample({
  clock: submitFx.done,
  fn: ({ params: id }) => ({ id, data: { submitted: true } }),
  target: Items.update,
});
sample({
  clock: unsubmitFx.done,
  fn: ({ params: id }) => ({ id, data: { submitted: false } }),
  target: Items.update,
});
```

Что теряется по сравнению с фабрикой:

- логика экземпляра — не один замкнутый кусок: редьюсеры в коллекции,
  `sample` и эффекты рядом с ней, на уровне модуля
- вложенность — это вложенность данных ([`child`](#child)), а не логики:
  когда верхний уровень становится коллекцией, логика всех уровней под ним
  тоже пишется на уровне модуля
- экземпляр не может владеть процессом — таймером, подпиской, автоматом с
  эффектами; см. [Как это устроено](./design#границы-применимости)

Если логика элемента — в основном такой граф, опишите его как
[модель](./models#setup): тогда у каждого экземпляра свои юниты.

## Коллекция {#collection}

```ts
import { collection } from '@effector-tools/models';

interface Todo {
  title: string;
  completed: boolean;
}

export const Todos = collection({
  name: 'todos', // unique: the sid of the state is `effector-models:todos`
  defaults: { title: '', completed: false } as Todo,
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    renamed: (todo, title: string) =>
      todo.title === title ? todo : { ...todo, title },
  },
});
```

Редьюсер, вернувший тот же объект, означает «ничего не изменилось»: стор не
обновляется, перерисовки нет. Редьюсер, вернувший `null`, удаляет экземпляр:

```ts
const Lines = collection({
  name: 'lines',
  defaults: { title: '', amount: 1 },
  // id для `add`: line-1, line-2, …; они не повторяются
  createId: index => `line-${index}`,
  events: {
    // на одну меньше; последняя забирает строку с собой
    reduced: line =>
      line.amount > 1 ? { ...line, amount: line.amount - 1 } : null,
  },
});

Lines.add({ title: 'Tea' }); // id выдаёт сама коллекция
```

Когда id нужны сразу — чтобы сослаться на новые экземпляры из другой коллекции, —
используйте `addFx`: он делает то же самое и возвращает id. Копия через
`attach` слышит только свои вызовы, поэтому чужие создания строк не
примешиваются:

```ts
const addLinesFx = attach({ effect: Lines.addFx });

sample({ clock: linesRequested, target: addLinesFx });
sample({ clock: addLinesFx.doneData, target: orderLinesAttached });
```

| Юнит            | Payload                       | Поведение                                        |
| --------------- | ----------------------------- | ------------------------------------------------ |
| `$state` | — | `{ ids, instances, aliases }`: только для чтения, с sid |
| `seed(instances)` | — | `[store, state]` для `fork({ values: [Todos.seed({ a: {...} })] })` |
| `restore` | `CollectionState` | заменяет состояние целиком, без фактов: сохранение, отмена |
| `$instances` | — | `Record<id, State>`, выводится из `$state` |
| `$ids` | — | `string[]` в порядке коллекции; обновляется, только когда меняется набор или порядок |
| `create`        | `{ id, data? }` или массив    | создаёт с defaults, существующий id заменяется   |
| `upsert`        | `{ id, data? }` или массив    | дополняет существующий экземпляр или создаёт     |
| `set` | массив `{ id, data? }` | заменяет коллекцию: удаляет пропавшие, создаёт новые, заменяет остальные |
| `update`        | `{ id, data }`                | только существующие экземпляры                   |
| `delete`        | `id` или `id[]`               |                                                  |
| `rename`        | `{ from, to }`                | переносит экземпляр на новый id одним шагом      |
| `move` | `{ id, to }`, `{ id, before }` или `{ id, after }` | переставляет экземпляр в порядке коллекции |
| `clear` | — | удаляет всё; id приходят в `deleted` |
| `events.<name>` | `{ id, payload }`             | синхронно применяет редьюсер                     |
| `missed`        | `{ action, ids }`             | записи, адресованные отсутствующим экземплярам   |
| `applied` | `{ action, changes }` | факт: событие экземпляра или `update` изменили экземпляры; в `changes` — `{ id, prev, next }` |
| `created` | `string[]` | факт: id экземпляров, которых до записи не было |
| `deleted` | `string[]` | факт: настоящие id удалённых экземпляров, затем их алиасы |
| `renamed` | `{ from, to }` | факт: экземпляр перенесён, `from` — настоящий id |
| `$aliases` | — | `Record<alias, id>`; см. [алиасы](#алиасы) |
| `alias` | `{ alias, id }` или массив | добавляет алиасы существующим экземплярам |
| `unalias` | `alias` или `alias[]` | убирает алиасы, экземпляры остаются; алиасы уходят в `deleted` |

Записи синхронны: `sample` на том же такте уже видит результат. Каждая
запись — редьюсер стора `$state`, поэтому команды, запущенные подряд в одном
такте, применяются в том порядке, в каком Effector их доставляет, и ни одна не
теряется.

С `autoCreate: true` экземпляр создаётся при первой записи: `update` и события
экземпляра, адресованные отсутствующему id, применяются к `defaults`, а не
уходят в `missed`. Это удобно, когда экземпляр один или появляется сам собой.

Чтобы положить в коллекцию свежие данные с сервера, используйте `set`. Он
сравнивает список с тем, что уже есть: пропавшие экземпляры удаляются, новые
создаются, остальные заменяются. В отличие от `clear` и следом `create`, в
`deleted` попадает только то, что действительно исчезло, поэтому ссылки на
оставшиеся экземпляры сохраняются, а экземпляр, значения которого не
поменялись, сохраняет ссылку и ничего не перерисовывает.

```ts
sample({
  clock: loadTodosFx.doneData,
  fn: todos => todos.map(({ id, ...data }) => ({ id, data })),
  target: Todos.set,
});

// Факт, а не команда: срабатывает на `create`, `upsert`, `set` и `autoCreate`.
sample({ clock: Todos.created, target: analyticsFx });
```

Порядок в `$ids` — порядок создания, пока вы его не поменяете. `move` ставит
экземпляр на позицию или рядом с другим — этого достаточно для
drag-and-drop. Чтобы показать экземпляры в вычисляемом порядке, не трогая
коллекцию, отсортируйте [линзу](#линзы):

```ts
Todos.move({ id: 'c', to: 0 });
Todos.move({ id: 'c', before: 'a' });
Todos.move({ id: 'c', after: 'b' });

const byTitle = lens(Todos).sortBy((a, b) => a.title.localeCompare(b.title));
byTitle.$ids; // Store<string[]>
```

Выборка удаляется через `sample` или, короче, [линзой](#линзы):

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

### Выбор строки коллекции {#at}

Передайте в [`collection.at(id)`](./api#collection) строку или стор с id. Привязка возвращает `$state` и `events`. Стор учитывает алиасы и возвращает `null`, если строки нет. При пустом выборе команда пропускается.

```ts
import { createStore } from 'effector'

const $selected = createStore<string | null>('a')
const todo = Todos.at($selected)
Todos.create({ id: 'a', data: { title: 'Draft' } })
todo.events.renamed('Final')
const $todo = todo.$state
```

Для динамической модели используйте [`Notes.instances.at(id)`](./models#setup-at).

## Связи

Ссылка — это обычное поле с id. Связь лишь поддерживает такие поля в
согласованном состоянии.

Связь реагирует на данные такими, какими они были в момент факта. Если один
`sample` удаляет список и тут же создаёт его заново с новыми карточками —
например, при перезагрузке данных с сервера, — каскад уберёт старые карточки и
оставит новые, хотя выполняется после обеих команд. То же со ссылками:
ссылка, записанная после удаления цели, указывает на новый экземпляр с тем же
id и сохраняется.

Один случай приблизительный: список ссылок, перезаписанный после факта,
сохраняется целиком, даже если в новом списке остался удалённый id.

### child

Дети хранят id родителя и удаляются вместе с ним.

```ts
import { child, collection } from '@effector-tools/models';

export const Subtasks = collection({
  name: 'subtasks',
  defaults: { todoId: '', title: '', completed: false },
  events: {
    toggled: subtask => ({ ...subtask, completed: !subtask.completed }),
  },
});

export const subtasks = child({
  parent: Todos,
  children: Subtasks,
  key: 'todoId',
});

subtasks.$idsByParent; // Store<Record<todoId, subtaskId[]>>
```

- `parent.delete` и `parent.clear` удаляют детей
- `parent.rename` переносит детей на новый id родителя

Коллекция может быть дочерней для самой себя — получается дерево произвольной
глубины. У корня ключ равен `null`, а удаление узла удаляет всю его ветку:

```ts
const Nodes = collection({
  name: 'nodes',
  defaults: { parentId: null as string | null, title: '' },
});

const nodes = child({ parent: Nodes, children: Nodes, key: 'parentId' });
```

### ref

Поле, указывающее на экземпляры другой коллекции: один id (`string | null`) или
список (`string[]`).

```ts
import { collection, ref } from '@effector-tools/models';

const Dashboards = collection({
  name: 'dashboards',
  defaults: { selected: [] as string[], pinned: null as string | null },
});

ref({ from: Dashboards, field: 'selected', to: Counters });
ref({ from: Dashboards, field: 'pinned', to: Counters });
```

Удалённый экземпляр пропадает из списков, одиночная ссылка становится `null`;
переименованный экземпляр переименовывается и в ссылках.

Результат `ref` отвечает на обратный вопрос — кто ссылается на экземпляр:

```ts
const selected = ref({ from: Dashboards, field: 'selected', to: Counters });

selected.$idsByTarget; // Store<Record<counterId, dashboardId[]>>
```

### union

Несколько коллекций с общим интерфейсом. Экземпляр адресуется парой
`{ kind, id }`.

```ts
import { collection, ref, union } from '@effector-tools/models';

const passengers = union({ adult: Adults, kid: Kids });

passengers.$instances; // Store<{ adult: Record<id, Adult>; kid: Record<id, Kid> }>
passengers.create({ kind: 'adult', id: 'p2', data: { name: 'Ann' } }); // routed to Adults.create
passengers.delete({ kind: 'kid', id: 'p1' });

type Passenger = { kind: 'adult'; id: string } | { kind: 'kid'; id: string };

const Bookings = collection({
  name: 'bookings',
  defaults: { passengers: [] as Passenger[] },
});

ref({ from: Bookings, field: 'passengers', to: passengers });
```

## Линзы

Линза описывает выборку экземпляров; её сторы и события берутся из неё.
Когда линзы стоит использовать, рассказано в [учебнике](./lenses).

```ts
import { collection, lens } from '@effector-tools/models';

const completed = lens(Todos).where(todo => todo.completed);

sample({ clock: completedCleared, target: completed.delete });
sample({ clock: allToggled, target: lens(Todos).field('completed').set });
```

| Шаг | Что выбирает |
| --- | --- |
| `lens(Todos)` | все экземпляры, в порядке коллекции |
| `.where((state, id) => boolean)` | те, для которых условие истинно |
| `.where(source, (state, source, id) => boolean)` | то же; условие видит ещё стор или объект со сторами |
| `.only(ids)` | те, чьи id перечислены |
| `.sortBy((a, b) => number)` | те же экземпляры в порядке функции сравнения |
| `.first()` / `.last()` | первый или последний из выбранных |

| Свойство | Тип | Поведение |
| --- | --- | --- |
| `$ids` | `Store<string[]>` | обновляется, только когда меняется набор или порядок |
| `$items` | `Store<State[]>` | обновляется, только когда меняется один из выбранных |
| `$count` | `Store<number>` | |
| `update` | `EventCallable<Partial<State> \| (state) => State>` | для каждого выбранного экземпляра |
| `delete` | `EventCallable<void>` | удаляет выбранные |
| `events.<имя>` | `EventCallable<payload>` | событие экземпляра для каждого выбранного |
| `field(key).$values` | `Store<Value[]>` | поле у выбранных |
| `field(key).set` | `EventCallable<Value>` | записывает поле каждого выбранного |
| `field(key).over` | `EventCallable<(value) => Value>` | применяет к нему функцию |

Выборка вычисляется в момент записи, внутри редьюсера коллекции. Сторы и события
создаются при первом обращении, поэтому линзы объявляются на уровне модуля.
Линза с источником читает его так же, как `sample` с `source`.

## Вычисляемые значения

То, что выводится для каждого экземпляра, — цена, зависящая от другой
коллекции, ошибки строки, счётчики по ветке — это вычисляемое значение. Оно
объявляется один раз, а компонент получает его вместе с экземпляром:

```ts
import { collection, computed } from '@effector-tools/models';

// Цена строки заказа лежит в меню: источник — другая коллекция.
const rows = computed(OrderLines, Dishes.$instances, (line, menu) => ({
  total: (menu[line.dish]?.price ?? 0) * line.amount,
}));
```

```tsx
const line = useCollection(OrderLines, id, { row: rows });

line.row?.total;
```

Пересчитываются только изменившиеся экземпляры, а результат с теми же
полями сохраняет ссылку. Последний аргумент функции, `get`, читает значение
другого экземпляра — так записывается величина по ветке дерева. Подробнее —
в [справочнике по API](./api#computed).

## Алиасы

Один экземпляр доступен под несколькими id — например, под id из маршрута и
под id с сервера. Экземпляр по-прежнему хранится один раз; алиасы живут в
коллекции, в `$aliases`, и следуют за жизнью экземпляров.

```ts
Chats.alias({ alias: 'route-id', id: 'server-id' });
Chats.$aliases; // Store<Record<alias, id>>

// Везде, где принимается id, принимается и алиас.
Chats.events.renamed({ id: 'route-id', payload: 'Новое название' });
Chats.update({ id: 'route-id', data: { title: 'Новое название' } });
Chats.delete('route-id');

Chats.unalias('route-id'); // экземпляр остаётся
```

```tsx
const chat = useCollection(Chats, routeId);
chat.events.renamed('New title');
const messageIds = useChildIds(messages, routeId);
```

- `update`, `upsert`, `delete`, `rename`, события экземпляров и все хуки
  понимают алиасы; `create` — нет: экземпляр, созданный с id алиаса,
  вытесняет алиас, настоящий id всегда важнее
- удаление и очистка экземпляров убирают их алиасы, `rename` переносит их
- алиас на несуществующий экземпляр или с id существующего не создаётся
- связи видят сквозь алиасы: ребёнок или ссылка могут хранить алиас цели —
  каскад и очистка ссылок всё равно сработают
- `unalias` сообщает снятые алиасы в `deleted`: ссылка, в которой записан
  алиас, очищается, а дочерние с ним удаляются — как для удалённого id. По
  возможности храните в данных настоящие id; их дают
  `useResolvedId(collection, id)` и `resolveAlias(aliases, id)`

Чтобы реагировать на изменения, подписывайтесь на факты, а не на команды:
в `Chats.deleted` — настоящие id удалённых экземпляров и следом их алиасы,
в `Chats.renamed` — `{ from, to }` с настоящим `from`.

Используйте `rename`, когда экземпляр просто переезжает на новый id, и
алиасы — когда должны работать оба id.

## React

`useCollection` собирает всё, что компоненту нужно про один экземпляр:

```tsx
import {
  childrenOf,
  useInstanceIds,
  useCollection,
} from '@effector-tools/models/react';

function TodoItem({ id }: { id: string }) {
  // Один хук на один экземпляр: состояние, события, запись и его дети.
  const todo = useCollection(Todos, id, {
    subtaskIds: subtasks,
    done: childrenOf(subtasks, countCompleted),
  });

  if (!todo.state) return null;

  return (
    <li>
      <label>
        <input
          type="checkbox"
          checked={todo.state.completed}
          onChange={() => todo.events.toggled()}
        />
        {todo.state.title} ({todo.done}/{todo.subtaskIds.length})
      </label>
      <button onClick={() => todo.remove()}>×</button>
    </li>
  );
}

function TodoList() {
  return useInstanceIds(Todos).map(id => <TodoItem key={id} id={id} />);
}
```

| Поле | Значение |
| --- | --- |
| `state` | экземпляр или `undefined` |
| `exists` | существует ли экземпляр |
| `id` | настоящий id, в том числе если передан алиас |
| `events.<имя>(payload)` | события экземпляра, привязанные к id и scope |
| `update(data)` | патч или функция, как в `collection.update` |
| `remove()` | удаляет экземпляр |
| ваши ключи | связь даёт id детей, `childrenOf(relation)` — самих детей, `childrenOf(relation, selector, isEqual?)` — выбранное из них значение |

Компонент перерисовывается, когда меняется экземпляр или запрошенное
значение; агрегат — только когда меняется его результат. Действия сохраняют
ссылки, пока id тот же. Набор ключей должен быть постоянным между рендерами,
а селектор в `childrenOf` — стабильным, чтобы не переподписываться.

Для [объединения](#union) вместо id передаётся ссылка. Результат сужается по
`kind` — состояние и события принадлежат коллекции этого вида — и равен
`undefined`, если такого экземпляра нет:

```tsx
const passenger = useCollection(passengers, { kind: 'kid', id });

if (passenger?.kind === 'kid') {
  passenger.state.age;
  passenger.events.aged(7);
  passenger.remove();
}
```

Хуки ниже — части, из которых собран `useCollection`. Используйте их, когда
компоненту нужно что-то одно: например, `useInstance` с селектором, чтобы
подписаться на единственное поле.

| Хук                                | Возвращает                                              |
| ---------------------------------- | ------------------------------------------------------- |
| `useInstance(Todos, id)`           | экземпляр или `undefined`                               |
| `useInstance(Todos, id, selector)` | выбранное значение; перерисовка только при его смене    |
| `useInstanceIds(Todos)`            | id; перерисовка при смене их набора или порядка         |
| `useChildIds(relation, parentId)`  | id детей одного родителя                                |
| `useChildren(relation, parentId, selector?)` | сами дети или агрегат по ним |
| `useUnionInstance(union, ref)`     | `{ kind, id, state }` или `undefined`                   |
| `useReferrerIds(ref, targetId)` | id экземпляров, которые ссылаются на цель связи `ref` |
| `useComputed(computed, id)` | вычисляемое значение одного экземпляра |
| `useResolvedId(collection, id)` | настоящий id по id, который может быть алиасом |

## Solid

::: warning Экспериментально
Привязки покрыты тестами, но ни одно приложение-пример их пока не
использует. Их API может поменяться в минорной версии.
:::

Те же хуки для Solid — из `@effector-tools/models/solid`. Они работают со
scope из `Provider` пакета `effector-solid`.

```tsx
import { For, Show } from 'solid-js';
import {
  childrenOf,
  useInstanceIds,
  useCollection,
} from '@effector-tools/models/solid';

function TodoItem(props: { id: string }) {
  const todo = useCollection(Todos, () => props.id, {
    subtaskIds: subtasks,
    done: childrenOf(subtasks, countCompleted),
  });

  return (
    <Show when={todo.state}>
      {state => (
        <li>
          <label>
            <input
              type="checkbox"
              checked={state().completed}
              onChange={() => todo.events.toggled()}
            />
            {state().title} ({todo.done}/{todo.subtaskIds.length})
          </label>
          <button onClick={() => todo.remove()}>×</button>
        </li>
      )}
    </Show>
  );
}

function TodoList() {
  const ids = useInstanceIds(Todos);

  return <For each={ids()}>{id => <TodoItem id={id} />}</For>;
}
```

Имена и аргументы те же, что в React. Отличия следуют из устройства Solid —
компонент выполняется один раз:

- Id, id родителя и ссылку можно передать функцией: `() => props.id`.
  Результат следует за ней. Обычное значение читается один раз.
- `useCollection(Todos, id, related?)` возвращает объект, свойства которого
  читаются как свойства `props`: `todo.state`, `todo.done`. Каждое
  отслеживается отдельно; деструктуризация эту связь разрывает.
- Остальные хуки — и `useCollection(union, ref)` — возвращают функцию чтения:
  `useInstance(Todos, id)()`.
- Действия читают id в момент вызова, поэтому всегда уходят текущему
  экземпляру.

`effector-solid` 0.23 работает только с Solid 1.x — и эти привязки тоже.

## Vue

::: warning Экспериментально
Привязки покрыты тестами, но ни одно приложение-пример их пока не
использует. Их API может поменяться в минорной версии.
:::

Те же хуки для Vue 3 — из `@effector-tools/models/vue`. Они работают со
scope, переданным в `EffectorScopePlugin` из `effector-vue/composition`.

```vue
<script setup lang="ts">
import { childrenOf, useCollection } from '@effector-tools/models/vue';

const props = defineProps<{ id: string }>();
const todo = useCollection(Todos, () => props.id, {
  subtaskIds: subtasks,
  done: childrenOf(subtasks, countCompleted),
});
</script>

<template>
  <li v-if="todo.state">
    <label>
      <input
        type="checkbox"
        :checked="todo.state.completed"
        @change="todo.events.toggled()"
      />
      {{ todo.state.title }} ({{ todo.done }}/{{ todo.subtaskIds.length }})
    </label>
    <button @click="todo.remove()">×</button>
  </li>
</template>
```

```vue
<script setup lang="ts">
import { useInstanceIds } from '@effector-tools/models/vue';

const ids = useInstanceIds(Todos);
</script>

<template>
  <TodoItem v-for="id in ids" :key="id" :id="id" />
</template>
```

Имена и аргументы те же, что в React. Отличия:

- Id, id родителя и ссылку можно передать ref-ом или функцией:
  `() => props.id`. Результат следует за ней.
- `useCollection(Todos, id, related?)` возвращает обычный объект, свойства
  которого читаются как свойства `props` — в шаблоне и в `computed`:
  `todo.state`, `todo.done`. Каждое отслеживается отдельно;
  деструктуризация эту связь разрывает. Объект — не `reactive`: состояние
  остаётся тем самым объектом, который хранит стор.
- Остальные хуки — и `useCollection(union, ref)` — возвращают `ComputedRef`.
- Действия читают id в момент вызова.
