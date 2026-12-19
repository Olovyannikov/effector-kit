# Справочник по API: модели

Все экспорты `@effector-tools/models` по порядку: сигнатура, параметры,
результат и граничные случаи. Для знакомства сначала прочитайте
[обзор](./models); эта страница — чтобы быстро найти нужное.

| Точка входа | Экспорты |
| --- | --- |
| `@effector-tools/models` | [`model`](#model), [`spawn`](#spawn), [`KeyTakenError`](#keytakenerror), [`collection`](#collection), [`collectionState`](#collectionstate), [`resolveAlias`](#resolvealias), [`child`](#child), [`normalize`](#normalize), [`ref`](#ref), [`union`](#union), [`lens`](#lens), [`computed`](#computed) |
| `@effector-tools/models/legacy` | [`model` 0.12](./migration-0-13#legacy) |
| `@effector-tools/models/react` | [`useModel`](#usemodel), [`useCollection`](#usecollection), [`childrenOf`](#childrenof), [`useInstance`](#useinstance), [`useInstanceIds`](#useinstanceids), [`useChildIds`](#usechildids), [`useChildren`](#usechildren), [`useComputed`](#usecomputed), [`useReferrerIds`](#usereferrerids), [`useUnionInstance`](#useunioninstance), [`useResolvedId`](#useresolvedid) |
| `@effector-tools/models/solid` | те же хуки для [Solid](#solid) и тип `MaybeAccessor` |
| `@effector-tools/models/vue` | те же хуки для [Vue](#vue) |

Корневые модели объявляйте на уровне модуля. Дочерние модели создавайте внутри описания родителя. Свойства, имя
которых начинается с `~`, — внутренние и в публичный API не входят.

## Модель или коллекция? {#comparison}

| Задача | [Модель](#model) | [Коллекция](#collection) |
| --- | --- | --- |
| Создать | `Notes.instances.create({ id, payload })` | `Todos.create({ id, data })` |
| Повторно создать активный id | Сохраняет экземпляр | Заменяет значениями из `defaults` и `data` |
| Прочитать все строки | `Notes.instances.$state` | `Todos.$instances` |
| Выбрать id | `const note = Notes.instances.at(id)` | `const todo = Todos.at(id)` |
| Прочитать выбранную строку | `note.instance.$state` | `todo.$state` |
| Отправить команду | `note.edit(text)` | `todo.events.renamed(text)` |
| Узнать об удалении | `Notes.instances.deleted` передаёт `{ id, state }` | `Todos.deleted` передаёт `string[]` |
| Прочитать в React | [`useModel(Notes, id)`](#usemodel) | [`useCollection(Todos, id)`](#usecollection) |

## collection {#collection}

```ts
function collection<State extends object, Payloads = {}>(
  config: CollectionConfig<State, Payloads>,
): Collection<State, Payloads>;
```

Создаёт коллекцию: простые записи одной формы, адресуемые по id. Для юнитов
на каждый экземпляр — [модель](#model).

```ts
const Todos = collection({
  name: 'todos',
  defaults: { title: '', completed: false },
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    renamed: (todo, title: string) =>
      todo.title === title ? todo : { ...todo, title },
  },
});
```

### Конфигурация

| Параметр | Тип | Описание |
| --- | --- | --- |
| `name` | `string` | обязательное уникальное имя: sid состояния — `effector-models:<name>` |
| `defaults` | `State` | значения нового экземпляра; из них выводится `State` |
| `events` | `Record<string, (state, payload) => State>` | события экземпляра: чистые редьюсеры. Тип payload берётся из второго аргумента |
| `autoCreate` | `boolean` | `update` и события экземпляра, адресованные отсутствующему id, применяются к `defaults`, а не уходят в `missed`. По умолчанию `false` |
| `createId` | `(index: number) => string` | id экземпляра, созданного через `add`, по его номеру (с единицы). По умолчанию — `<name>-<номер>` |

Редьюсер, вернувший тот же объект, означает «ничего не поменялось»: стор не
обновляется, факта `applied` нет, перерисовки нет. Редьюсер, вернувший
`null`, удаляет экземпляр — с алиасами, фактом `deleted` и каскадом по
связям, как `delete`. С `autoCreate` это значит
ещё и то, что экземпляр не создаётся.

### Сторы

| Стор | Тип | Описание |
| --- | --- | --- |
| `$state` | `Store<CollectionState<State>>` | `{ ids, instances, aliases }`: состояние коллекции одним стором с sid. Только для чтения: в него пишут команды. Засевается через `seed` |
| `$instances` | `Store<Record<string, State>>` | экземпляры по настоящему id |
| `$ids` | `Store<string[]>` | id в порядке коллекции: порядок создания, пока его не поменяли `move` или `set`. Обновляется, только когда меняется набор или порядок |
| `$aliases` | `Store<Record<string, string>>` | алиас → настоящий id |

### Команды

Каждая команда — `EventCallable`. Везде, где принимается id, принимается и
массив id (тип `Ids = string | readonly string[]`), а вместо id подходит
алиас — кроме `create`.

| Команда | Payload | Поведение |
| --- | --- | --- |
| `create` | `{ id, data? }` или массив | создаёт экземпляр из `defaults` и `data`. Существующий id заменяется целиком и остаётся на своём месте. У [модели](#model) вызов `instances.create` пропускает активные id. Алиас с таким id убирается: настоящий id всегда важнее |
| `add` | `data`, их массив или ничего | создаёт экземпляры с id, которые коллекция выдаёт сама, — см. `createId`. Id не повторяются и после удаления; их сообщает `created` |
| `addFx` | как у `add` | эффект: то же, что `add`, а результат — выданные id в порядке данных. Копия через `attach` получает id только своих вызовов |
| `upsert` | `{ id, data? }` или массив | дополняет существующий экземпляр полями `data` или создаёт новый из `defaults` и `data` |
| `set` | массив `{ id, data? }` | заменяет коллекцию списком: экземпляры, которых в нём нет, удаляются, новые создаются, остальные заменяются на `defaults` и `data`. Экземпляр, значения которого не поменялись, сохраняет ссылку; порядок id становится порядком списка. Id берутся как есть, как в `create` |
| `update` | `{ id, data }` | `data` — патч или функция `(state) => State`. Только существующие экземпляры; отсутствующие id сообщаются в `missed` |
| `delete` | `Ids` | удаляет экземпляры и их алиасы. Отсутствующие id пропускаются |
| `rename` | `{ from, to }` | переносит экземпляр на id `to` одним шагом. Он остаётся на своём месте, алиасы переезжают следом, экземпляр, который уже живёт под `to`, сначала удаляется — с фактом `deleted`, своими детьми и ссылками на него, как при `delete`. Отсутствующий `from` сообщается в `missed` |
| `move` | `{ id, to }`, `{ id, before }` или `{ id, after }` | переставляет экземпляр в порядке коллекции. `to` — позиция, считая без самого экземпляра; за пределами списка — начало или конец. `before` и `after` принимают id другого экземпляра. Отсутствующий экземпляр или ориентир сообщается в `missed` |
| `clear` | — | удаляет все экземпляры и алиасы |
| `at(id)` | `AtId` | Возвращает `At<State, Events>` с полями `$state` и `events`. См. [привязку коллекции](./collections#at). |
| `alias` | `{ alias, id }` или массив | добавляет алиас; `id` может быть другим алиасом — хранится настоящий id. Пропускается, если цели нет или если существует экземпляр с id `alias`. Существующий алиас переносится на новую цель |
| `unalias` | `Ids` | убирает алиасы; экземпляры остаются. Снятые алиасы уходят в `deleted` |
| `events.<имя>` | `{ id, payload }` | применяет редьюсер к каждому перечисленному экземпляру. `payload` обязателен, когда у редьюсера обязательный второй аргумент, иначе его можно не передавать |

Патч в `update` всегда даёт новый объект экземпляра, даже когда значения те
же. Чтобы такие записи пропускались, передайте функцию, которая возвращает
тот же объект.

Запись синхронная. Все записи — редьюсеры стора `$state`, поэтому команды,
запущенные подряд в одном такте, применяются по порядку и ни одна не
теряется.

### Факты

Факты — события только для чтения: они сообщают, что сделала запись.
Подписывайтесь на них, а не на команды.

| Факт | Payload | Когда срабатывает |
| --- | --- | --- |
| `created` | `string[]` | экземпляры появились: через `create`, `add`, `upsert`, `set` или первую запись при `autoCreate`. Содержит id, которых до записи не было; замена существующего экземпляра сюда не попадает |
| `deleted` | `string[]` | экземпляры удалены через `delete`, `set`, `clear`, линзу или каскад. Содержит настоящие id и следом их алиасы — все id, которые перестали вести к экземпляру |
| `renamed` | `{ from, to }` | `rename` перенёс экземпляр; `from` — настоящий id |
| `applied` | `{ action, changes }` | `update` или событие экземпляра изменили хотя бы один экземпляр. `action` — `'update'` или имя события, `changes` — список `{ id, prev, next }` |
| `missed` | `{ action, ids }` | `update`, `rename`, `move` или событие экземпляра адресованы отсутствующим экземплярам |

Замена или дополнение существующего экземпляра через `create`, `upsert` или
`set` фактов не даёт. `applied` срабатывает на каждый вызов — в
отличие от `sample` с `source`, который видит только последний вызов за
такт. Одна запись даёт не больше одного факта каждого вида: удаление вместе
с каскадом внутри той же коллекции — это один `deleted`.

### Остальные свойства

| Свойство | Тип | Описание |
| --- | --- | --- |
| `name` | `string` | имя из конфигурации |
| `defaults` | `State` | значения по умолчанию из конфигурации |
| `seed(instances, aliases?, lastId?)` | `[store, CollectionState]` | начальное состояние для `fork({ values: [Todos.seed({ a: { ... } })] })`. Порядок id — порядок ключей; `lastId` — номер, с которого продолжит `add` |
| `restore` | `EventCallable<CollectionState<State>>` | заменяет состояние целиком, без фактов и проверки связей: для сохранения и отмены по снимку |

## model {#model}

См. [описание модели](./models#setup) и [команды и события](./models#commands).

```ts
function model<A, C = void>(
  describe: (context: Context<C>) => A,
  options?: { name?: string; serialize?: 'ignore' },
): Model<C, A>
```

`C` — данные при создании. В `A` возвращайте локальные сторы, события, эффекты и вложенные модели. Зарезервированы `instances`, `instance`, `then`, `toJSON` и `@@unitShape`. В контексте есть `id: string`, `created: Event<C>`, `restored` и `deleted` (оба `Event<void>`), `$signal: Store<AbortSignal>`. См. [сохранение и активацию](./models#ssr).

| Поле | Поведение |
| --- | --- |
| `instances.create` | Принимает `{ id, payload }` или массив таких записей. Для `void` можно опустить `payload`. |
| `instances.delete` | Принимает строковый id или массив id. |
| `instances.$ids` | Активные id по порядку. |
| `instances.$state` | Стор со значением `Record<string, Row<A>>`. |
| `instances.created` | `Event<{ id: string; payload: C }>` |
| `instances.activate` | Восстанавливает оставшиеся сохранённые id в этом scope. |
| `instances.restored`, `instances.deleted` | Оба передают `{ id, state }`. |
| `instances.createFailed`, `instances.restoreFailed` | Оба передают `{ id, error, path }`. У каждого элемента пути есть `model` и `id`. |
| `instances.at(id)` | Привязка по строке или `Store<string \| null>`. См. [выбор экземпляра](./models#setup-at). |

Вызываемые события и эффекты становятся командами модели. Передайте `{ id, payload }`, массив записей или общий payload с массивом id. Производные события передают `{ id, payload }`. На привязке у обоих остаётся только payload. У привязки также есть дочерние модели и поле `instance` со сторами `$id`, `$state` и событиями `created` (данные создания), `restored` и `deleted` (состояние строки).

## spawn {#spawn}

В примерах используются [Exports и Confirmations](./models#setup-effect).

```ts
const runFx = spawn(Exports.runFx)
const confirmFx = spawn(Confirmations, (dialog, _question: string) =>
  dialog.instance.once('answered'),
)
```

Обе формы возвращают `Effect<P, D, unknown>`, который владеет временным экземпляром. В последнем аргументе можно передать `key: (params: P) => string` и `payload: (params: P) => C`. Укажите `payload`, если для создания нужен `C`, а `P` ему не соответствует. Занятый ключ даёт ошибку `KeyTakenError`. В обработчик приходят привязанные к scope команды и `instance` с `id`, `signal`, `once(eventName)` и `call(fn)`. См. [завершение и отмену](./models#setup-effect-how).

### KeyTakenError {#keytakenerror}

[`spawn`](#spawn) отклоняет вызов с `KeyTakenError`, если запрошенный ключ занят активным или сохранённым экземпляром. Состояние существующего экземпляра сохраняется. См. [выбор ключа](./models#setup-effect-key).

## collectionState {#collectionstate}

```ts
function collectionState<State>(
  instances: Record<string, State>,
  aliases?: Record<string, string>,
  lastId?: number,
): CollectionState<State>;
```

Собирает значение для `$state` из словаря экземпляров. Порядок id — порядок
ключей. Для `fork({ values })` со списком пар короче `Todos.seed(...)`;
`collectionState` — для значений по sid и для `restore`.

```ts
// То же, что `Todos.seed(...)`, для значений по sid.
const scope = fork({
  values: {
    [Todos.$state.sid!]: collectionState({ a: { title: 'A', completed: false } }),
  },
});
```

## resolveAlias {#resolvealias}

```ts
function resolveAlias(aliases: Record<string, string>, id: string): string;
```

Настоящий id по id, который может быть алиасом; id без алиаса возвращается
как есть. Пригодится внутри `sample`:

```ts
sample({
  clock: chatOpened,
  source: Chats.$aliases,
  fn: (aliases, routeId) => resolveAlias(aliases, routeId),
  target: messagesRequested,
});
```

## child {#child}

```ts
function child<Parent extends object, State extends object>(config: {
  parent: CollectionLike<Parent>;
  children: CollectionLike<State>;
  key: keyof State; // поле с типом `string` или `string | null`
}): Child<State>;
```

Объявляет, что экземпляры `children` принадлежат экземплярам `parent`.

| Параметр | Описание |
| --- | --- |
| `parent` | коллекция родителей |
| `children` | коллекция детей; может быть той же коллекцией — тогда это дерево |
| `key` | поле ребёнка с id (или алиасом) родителя. Его тип — `string` или `string \| null`; `null` значит «родителя нет» |

| Результат | Тип | Описание |
| --- | --- | --- |
| `children` | `CollectionLike<State>` | коллекция детей |
| `key` | `string` | поле ребёнка с id его родителя |
| `$idsByParent` | `Store<Record<string, string[]>>` | id детей по настоящему id родителя, в порядке коллекции детей |
| `parent.$aliases` | `Store<Record<string, string>>` | алиасы родителя; ими пользуются хуки |

Поведение:

- удаление родителей и `clear` удаляют их детей; в дереве уходит вся ветка
- `parent.rename` переписывает ключ у детей
- ребёнок, записанный в том же такте уже после удаления родителя, остаётся:
  он относится к новому родителю с тем же id

## normalize {#normalize}

```ts
function normalize(collection, spec): { set; upsert };
```

Раскладывает вложенный документ — ответ бэкенда, где дети лежат внутри
родителей, — по коллекциям одним событием.

```ts
const dishes = child({ parent: Restaurants, children: Dishes, key: 'restaurant' });

const menu = normalize(Restaurants, {
  id: (restaurant: RestaurantDto) => restaurant.name,
  nested: {
    dishes: {
      relation: dishes,
      // имя блюда уникально только внутри своего ресторана
      id: (dish, { parentId }) => `${parentId}/${dish.name}`,
    },
  },
});

sample({ clock: loadRestaurantsFx.doneData, target: menu.set });
```

| Параметр | Описание |
| --- | --- |
| `id` | `(item, { parentId, index }) => string`: id экземпляра. На верхнем уровне `parentId` равен `null` |
| `data` | необязательная `(item, context) => Partial<State>`: данные экземпляра. По умолчанию — элемент без вложенных списков |
| `nested` | необязательный: ключ элемента со списком → куда идёт этот список |

Вложенный список описывается связью [`child`](#child) и теми же параметрами:

| Параметр | Описание |
| --- | --- |
| `relation` | связь: экземпляры уходят в её коллекция, а её ключ — поле с id родителя — заполняется сам |
| `id`, `data`, `nested` | как выше; `parentId` здесь всегда строка |
| `recursive` | `true` вместо `id`, `data` и `nested`: дети устроены так же, как этот уровень. Это дерево любой глубины |

| Результат | Тип | Описание |
| --- | --- | --- |
| `set` | `EventCallable<Input[]>` | заменяет содержимое всех коллекций, которые затрагивает документ, как `collection.set`: пропавшее удаляется, новое создаётся, неизменённое сохраняет ссылку |
| `upsert` | `EventCallable<Input \| Input[]>` | дополняет коллекции документом, как `collection.upsert`; ничего не удаляет |

- Экземпляры появляются в порядке обхода документа: родитель, затем его
  дети.
- Каждая коллекция получает свою запись по тому же событию. Дерево — одна
  коллекция на всех уровнях: её экземпляры собираются в один список.
- Тип элемента берётся из аннотации первого аргумента `id`; элементы
  вложенных списков выводятся из него.

## ref {#ref}

```ts
function ref<State extends object, Target>(config: {
  from: CollectionLike<State>;
  field: keyof State; // поле с типом `Item | null` или `Item[]`
  to: Target; // коллекция или объединение
}): Ref<Target>;
```

Поддерживает целостность поля со ссылками. Поле остаётся обычными данными;
результат даёт обратный поиск.

| Параметр | Описание |
| --- | --- |
| `from` | коллекция, в которой лежат ссылки |
| `field` | поле: одна ссылка (`Item \| null`) или список (`Item[]`). Одиночная ссылка обязана допускать `null` |
| `to` | цель: коллекция (`Item` — это `string`) или [объединение](#union) (`Item` — это `{ kind, id }`) |

| Результат | Тип | Описание |
| --- | --- | --- |
| `to` | `Target` | цель в том виде, как её передали |
| `$idsByTarget` | `Store<Record<string, string[]>>` | кто ссылается на цель: id экземпляров `from` по настоящему id цели, в порядке `from`. Для объединения — `Store<{ [kind]: Record<string, string[]> }>`. Создаётся при первом обращении |

Поведение:

- удалённая цель пропадает из списков; одиночная ссылка становится `null`
- переименованная цель переименовывается в ссылках; остальные поля ссылки на
  объединение сохраняются
- ссылка может хранить алиас цели и всё равно будет вычищена
- ссылка, записанная в том же такте уже после факта, остаётся. Список,
  перезаписанный после факта, остаётся целиком

## union {#union}

```ts
function union<Models extends Record<string, CollectionLike<any>>>(
  models: Models,
): Union<Models>;
```

Несколько коллекций с общим интерфейсом: экземпляр адресуется парой
`{ kind, id }`, где `kind` — ключ в `models`.

| Свойство | Тип | Описание |
| --- | --- | --- |
| `models` | `Models` | коллекции в том виде, как их передали |
| `$instances` | `Store<{ [kind]: Record<string, State> }>` | экземпляры каждой коллекции |
| `$aliases` | `Store<{ [kind]: Record<string, string> }>` | алиасы каждой коллекции |
| `create` | `EventCallable<{ kind, id, data? } \| Array>` | уходит в `create` коллекции этого вида |
| `upsert` | `EventCallable<{ kind, id, data? } \| Array>` | уходит в `upsert` |
| `delete` | `EventCallable<{ kind, id } \| Array>` | уходит в `delete` |

Собственного состояния у объединения нет. Чтобы обновить экземпляр или
вызвать его событие, используйте коллекцию его вида или
[`useCollection`](#usecollection) в компоненте. Объединение можно передать в
[`ref`](#ref) как цель.

## lens {#lens}

```ts
function lens<State extends object, Payloads>(
  collection: Collection<State, Payloads>,
): Lens<State, Payloads>;
```

Линза описывает выборку экземпляров. `lens(Todos)` выбирает все; методы
ниже сужают выборку и возвращают новую линзу. Подробнее — в
[учебнике](./lenses).

| Метод | Выбирает |
| --- | --- |
| `where((state, id) => boolean)` | экземпляры, для которых условие истинно |
| `where(source, (state, source, id) => boolean)` | то же, со значением источника: стора или объекта со сторами, как в `combine` |
| `only(ids)` | экземпляры с перечисленными id, в порядке коллекции |
| `sortBy((a, b) => number)` | те же экземпляры в порядке функции сравнения, как в `Array.prototype.sort`; равные остаются в порядке коллекции. Сама коллекция не меняется. Тоже принимает источник: `sortBy(source, (a, b, source) => number)` |
| `first()` | первый из выбранных |
| `last()` | последний из выбранных |

| Свойство | Тип | Описание |
| --- | --- | --- |
| `$ids` | `Store<string[]>` | выбранные id; обновляется, только когда меняется набор или порядок |
| `$items` | `Store<State[]>` | выбранные экземпляры; обновляется, только когда меняется хотя бы один из них |
| `$count` | `Store<number>` | сколько выбрано |
| `update` | `EventCallable<Partial<State> \| ((state: State) => State)>` | патч или функция для каждого выбранного экземпляра |
| `delete` | `EventCallable<void>` | удаляет выбранные; сообщается в `deleted` |
| `events.<имя>` | `EventCallable<Payload>` | событие экземпляра для каждого выбранного; payload — тот, что у редьюсера, без id |
| `field(key)` | `FieldLens<State[K]>` | линза на одно поле выбранных |

| `field(key)` | Тип | Описание |
| --- | --- | --- |
| `$values` | `Store<Value[]>` | поле выбранных экземпляров, в их порядке |
| `set` | `EventCallable<Value>` | записывает значение в каждый выбранный экземпляр |
| `over` | `EventCallable<(value: Value) => Value>` | применяет функцию к полю |

- Выборка вычисляется в момент записи, по текущему состоянию, поэтому
  событие линзы ставится в `target` без `source`.
- Записи сообщаются в `applied`: с именем события для `events.<имя>`, с
  `'update'` для `update`, `set` и `over`.
- `set` и `over` пропускают экземпляры, у которых поле уже имеет это
  значение.
- Сторы и события создаются при первом обращении.
- Линза с источником читает его так же, как `sample` с `source`: одно и то
  же событие такой линзы, вызванное несколько раз за такт, применяется один
  раз, с последним payload.

## computed {#computed}

```ts
function computed(collection, fn): Computed<Result>;
function computed(collection, source, fn): Computed<Result>;
```

Значение, вычисленное для каждого экземпляра коллекции: цена строки заказа,
ошибки пассажира, счётчики задачи.

```ts
const rows = computed(OrderLines, Dishes.$instances, (line, menu, id) => ({
  id,
  total: (menu[line.dish]?.price ?? 0) * line.amount,
}));

rows.$instances; // Store<Record<id, { id: string; total: number }>>
```

| Аргумент | Описание |
| --- | --- |
| `collection` | коллекция или другое вычисляемое значение — всё, у чего есть `$instances`, `$ids` и `$aliases` |
| `source` | необязательный стор или объект со сторами, как в `combine`. Так значение видит другие коллекции |
| `fn` | `(state, id, get) => Result`, а с источником — `(state, source, id, get) => Result` |

| Результат | Тип | Описание |
| --- | --- | --- |
| `$instances` | `Store<Record<string, Result>>` | значения по id экземпляра |
| `$ids` | `Store<string[]>` | id коллекции |
| `$aliases` | `Store<Record<string, string>>` | алиасы коллекции |

- Функция вызывается заново только для изменившихся экземпляров. Смена
  источника вызывает её для всех.
- Результат с теми же полями (сравнение на один уровень) сохраняет ссылку,
  поэтому подписчики не перерисовываются.
- `get(id)` даёт значение другого экземпляра того же вычисления — для
  величин по ветке дерева. Значение, которое читает само себя через `get`,
  бросает ошибку.
- Вычисляемое значение только для чтения: писать в него нечего.
- В React используйте [`useComputed`](#usecomputed) или передайте
  вычисляемое значение в `related` хука [`useCollection`](#usecollection).

Если функция использует `get`, укажите тип её результата: его нельзя вывести
из функции, которая ссылается на собственный результат.

```ts
const stats = computed(
  Todos,
  todos.$idsByParent,
  (todo, idsByParent, id, get): { total: number } => ({
    total: (idsByParent[id] ?? []).reduce(
      (sum, child) => sum + (get(child)?.total ?? 0) + 1,
      0,
    ),
  }),
);
```

## React

Импортируются из `@effector-tools/models/react`. Хуки работают со scope из
`Provider` пакета `effector-react`. Везде, где принимается id, подходит и
алиас; `null` и `undefined` означают «экземпляра нет».

Что хук отдаёт для id, которого нет:

| Хук | Экземпляра нет |
| --- | --- |
| `useModel(model, id)` | `null` |
| `useCollection(collection, id)` | представление с `exists: false` и `state: undefined`; действия ничего не делают |
| `useCollection(union, ref)`, `useUnionInstance` | `undefined` |
| `useInstance`, `useComputed` | `undefined` или селектор, вызванный с `undefined` |
| `useChildIds`, `useChildren`, `useReferrerIds` | пустой список |

### useModel {#usemodel}

```ts
function useModel<C, A>(model: Model<C, A>, id: string | null | undefined): ModelView<A> | null
```

В представлении доступны значения сторов и привязанные команды с результатом `void`. Для отсутствующего или неактивного id хук возвращает `null`. Подписывайтесь на производные события через `model.instances.at(id)`. См. [пример компонента](./models#setup-component).

### useCollection {#usecollection}

```ts
function useCollection(collection, id, related?): CollectionView & RelatedValues;
function useCollection(union, ref): UnionView | undefined;
```

Всё про один экземпляр одним хуком.

| Аргумент | Описание |
| --- | --- |
| `collection` | коллекция |
| `id` | `string \| null \| undefined` |
| `related` | необязательный объект, значения которого — связь [`child`](#child) (даёт id детей) или [`childrenOf`](#childrenof) (даёт детей или выбранное из них значение) или значение [`computed`](#computed) (даёт значение этого экземпляра). Ключи `id`, `exists`, `state`, `events`, `update` и `remove` заняты. Набор ключей должен быть постоянным между рендерами |

| Поле | Тип | Описание |
| --- | --- | --- |
| `id` | `string \| null` | настоящий id, даже если передан алиас |
| `exists` | `boolean` | существует ли экземпляр |
| `state` | `State \| undefined` | экземпляр |
| `events.<имя>` | `(payload) => void` | события экземпляра, привязанные к id и scope |
| `update` | `(data) => void` | патч или функция, как в `collection.update` |
| `remove` | `() => void` | удаляет экземпляр |
| ваши ключи | `string[]` или выбранное значение | то, что запрошено в `related` |

Компонент перерисовывается, когда меняется сам экземпляр или запрошенное
значение. Действия сохраняют ссылки, пока id тот же.

Для объединения вторым аргументом идёт ссылка `{ kind, id }`, а результат —
`undefined`, если такого экземпляра нет. Иначе это
`{ kind, id, state, events, update, remove }`, суженное по `kind`.

### childrenOf {#childrenof}

```ts
function childrenOf(relation): ChildrenSpec<State, State[]>;
function childrenOf(relation, selector, isEqual?): ChildrenSpec<State, Selected>;
```

Для `related` в `useCollection`: дети экземпляра или выбранное из них значение —
сумма, счётчик. Передавайте стабильный `selector` (объявленный вне
компонента), чтобы не было переподписок.

### useInstance {#useinstance}

```ts
function useInstance(source, id): State | undefined;
function useInstance(source, id, selector, isEqual?): Selected;
```

Один экземпляр или выбранное из него значение. Компонент подписан только на
свой экземпляр. `selector` получает `undefined`, когда экземпляра нет;
`isEqual` по умолчанию — `Object.is`.

### useInstanceIds {#useinstanceids}

```ts
function useInstanceIds(source): string[];
```

Id экземпляров коллекции. Перерисовывает, только когда меняется их набор или
порядок. Принимает всё, у чего есть `$ids`, — коллекцию или [линзу](#lens).

### useChildIds {#usechildids}

```ts
function useChildIds(relation, parentId): string[];
```

Id детей одного родителя; пустой массив, когда их нет или когда `parentId` —
`null`. Перерисовывает, только когда меняется их набор или порядок.

### useChildren {#usechildren}

```ts
function useChildren(relation, parentId): State[];
function useChildren(relation, parentId, selector, isEqual?): Selected;
```

Дети одного родителя или выбранное из них значение. Без селектора массив
сохраняет ссылку, пока не поменялся ни один ребёнок; с селектором компонент
перерисовывается, только когда меняется выбранное значение.

### useComputed {#usecomputed}

```ts
function useComputed(computed, id): Result | undefined;
```

[Вычисляемое значение](#computed) одного экземпляра — по id или алиасу.
Компонент подписан только на своё значение.

### useReferrerIds {#usereferrerids}

```ts
function useReferrerIds(relation, targetId): string[];
function useReferrerIds(relation, { kind, id }): string[]; // цель — объединение
```

Id экземпляров, которые ссылаются на цель связи [`ref`](#ref); пустой
массив, когда таких нет. Перерисовывает, только когда меняется их набор или
порядок.

### useUnionInstance {#useunioninstance}

```ts
function useUnionInstance(union, ref): { kind, id, state } | undefined;
```

Экземпляр по ссылке `{ kind, id }`; `id` в результате — настоящий. Тип
`state` сужается по `kind`.

### useResolvedId {#useresolvedid}

```ts
function useResolvedId(collection, id: string): string;
function useResolvedId(collection, id: string | null | undefined): string | null;
```

Настоящий id по id, который может быть алиасом. Принимает всё, у чего есть
`$aliases`.

## Solid

::: warning Экспериментально
Привязки покрыты тестами, но ни одно приложение-пример их пока не
использует. Их API может поменяться в минорной версии.
:::

Импортируются из `@effector-tools/models/solid`. Хуки работают со scope из
`Provider` пакета `effector-solid` (Solid 1.x). Набор хуков и их аргументы
те же, что [в React](#react); отличия:

```ts
type MaybeAccessor<T> = T | (() => T);

function useCollection(collection, id: MaybeAccessor<Id>, related?): CollectionView & RelatedValues;
function useCollection(union, ref: MaybeAccessor<Ref>): () => UnionView | undefined;
function useInstance(source, id: MaybeAccessor<Id>, selector?, isEqual?): () => Selected;
function useModel<C, A>(model: Model<C, A>, id: MaybeAccessor<Id>): () => ModelView<A> | null;
```

| | React | Solid |
| --- | --- | --- |
| id, id родителя, ссылка | значение | значение или функция, которая его читает |
| `useCollection(collection, id, related?)` | объект, новый при каждом изменении | один объект; его свойства отслеживаются при чтении, как у `props` |
| `useCollection(union, ref)` и остальные хуки | значение | функция чтения |
| действия | привязаны к id рендера | читают id в момент вызова |
| набор ключей в `related` | должен быть постоянным | фиксируется при вызове |

Функция чтения меняется ровно тогда, когда хук React вызвал бы перерисовку:
при изменении своего экземпляра, набора id, выбранного значения.

## Vue

::: warning Экспериментально
Привязки покрыты тестами, но ни одно приложение-пример их пока не
использует. Их API может поменяться в минорной версии.
:::

Импортируются из `@effector-tools/models/vue`. Хуки работают со scope,
переданным в `EffectorScopePlugin` из `effector-vue/composition` (Vue 3.4 и
новее). Набор хуков и их аргументы те же, что [в React](#react); отличия:

```ts
function useCollection(collection, id: MaybeRefOrGetter<Id>, related?): CollectionView & RelatedValues;
function useCollection(union, ref: MaybeRefOrGetter<Ref>): ComputedRef<UnionView | undefined>;
function useInstance(source, id: MaybeRefOrGetter<Id>, selector?, isEqual?): ComputedRef<Selected>;
function useModel<C, A>(model: Model<C, A>, id: MaybeRefOrGetter<Id>): ComputedRef<ModelView<A> | null>;
```

| | React | Vue |
| --- | --- | --- |
| id, id родителя, ссылка | значение | значение, ref или функция |
| `useCollection(collection, id, related?)` | объект, новый при каждом изменении | один обычный объект; его свойства отслеживаются при чтении |
| `useCollection(union, ref)` и остальные хуки | значение | `ComputedRef` |
| действия | привязаны к id рендера | читают id в момент вызова |
| набор ключей в `related` | должен быть постоянным | фиксируется при вызове |

`ComputedRef` меняется ровно тогда, когда хук React вызвал бы перерисовку.

## Типы

| Тип | Описание |
| --- | --- |
| `Collection<State, Payloads>` | результат `collection` |
| `Model<C, A>` | Результат [model](#model) |
| `ModelOptions` | `name` и `serialize` |
| `Context<C>` | Аргумент описания |
| `AtId` | `string \| Store<string \| null>` |
| `At<State, Events>` | Результат [`collection.at`](./collections#at) |
| `ModelAt<C, A>` | Результат `instances.at` |
| `Row<A>` | Значения возвращённых сторов |
| `Run<A>` | Первый аргумент обработчика `spawn` |
| `ModelView<A>` | Представление из адаптеров React, Solid и Vue |
| `CollectionConfig<State, Payloads>` | аргумент `collection` |
| `CollectionLike<State>` | часть коллекции, нужная связям: подходит коллекция с любыми событиями экземпляра |
| `CollectionState<State>` | `{ ids: string[]; instances: Record<string, State>; aliases: Record<string, string>; lastId?: number }`. `lastId` — номер последнего id, выданного через `add`, — появляется с первым `add` |
| `Instances<State>` | `Record<string, State>` |
| `Ids` | `string \| readonly string[]` |
| `Reducer<State, Payload>` | `(state: State, payload: Payload) => State \| null` |
| `Reducers<State, Payloads>` | редьюсеры по типам их payload |
| `CreateParams<State>` | `{ id: string; data?: Partial<State> }` |
| `UpdateParams<State>` | `{ id: Ids; data: Partial<State> \| ((state: State) => State) }` |
| `RenameParams` | `{ from: string; to: string }` |
| `MoveParams` | `{ id: string }` и одно из `to: number`, `before: string`, `after: string` |
| `AliasParams` | `{ alias: string; id: string }` |
| `InstanceEventParams<Payload>` | `{ id: Ids; payload: Payload }`; `payload` необязателен, когда редьюсер его не требует |
| `Applied<State>` | `{ action: string; changes: { id: string; prev: State; next: State }[] }` |
| `Missed` | `{ action: string; ids: string[] }` |
| `Child<State>`, `ChildConfig<Parent, State>` | результат и аргумент `child` |
| `Normalizer<Input>`, `NormalizeSpec`, `NestedSpec`, `NormalizeContext`, `NestedContext` | результат `normalize`, его описание уровня и вложенного списка и второй аргумент `id` и `data` |
| `Ref<Target>`, `RefConfig<State, Target>` | результат и аргумент `ref` |
| `Referrers` | `Record<string, string[]>`: id ссылающихся по id цели |
| `StateOf<M>` | тип экземпляра коллекции: `StateOf<typeof Todos>` |
| `Union<Models>`, `UnionModels` | результат и аргумент `union` |
| `UnionRef<Models>` | `{ kind, id }` для каждого ключа объединения |
| `UnionCreateParams<Models>` | `{ kind, id, data? }` для каждого ключа объединения |
| `UnionInstances<Models>` | значение `union.$instances` |
| `Lens<State, Payloads>`, `FieldLens<Value>` | результат `lens` и `lens.field` |
| `Computed<Result>`, `ComputedTarget<State>`, `ComputedGet<Result>` | результат `computed`, то, над чем оно строится, и тип `get` |
| `LensSource`, `LensSourceValue<Source>` | источник линзы — стор или объект со сторами — и его значение |
| `CollectionView`, `UnionView`, `UnionInstance`, `ChildrenSpec` | результаты хуков; экспортируются из `/react`, `/solid` и `/vue` |
| `MaybeAccessor<T>` | `T \| (() => T)`: аргумент хука Solid; из `/solid` |

`StateOf` даёт тип экземпляра, не объявляя его отдельно:

```ts
type Todo = StateOf<typeof Todos>;
```
