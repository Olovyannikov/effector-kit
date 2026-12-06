# Справочник по API: модели

Все экспорты `@effector-tools/models` по порядку: сигнатура, параметры,
результат и граничные случаи. Для знакомства сначала прочитайте
[обзор](./keyed-models); эта страница — чтобы быстро найти нужное.

| Точка входа | Экспорты |
| --- | --- |
| `@effector-tools/models` | [`model`](#model), [`modelState`](#modelstate), [`resolveAlias`](#resolvealias), [`child`](#child), [`normalize`](#normalize), [`ref`](#ref), [`union`](#union), [`lens`](#lens), [`computed`](#computed), [`task`](#task) |
| `@effector-tools/models/react` | [`useModel`](#usemodel), [`childrenOf`](#childrenof), [`useInstance`](#useinstance), [`useInstanceIds`](#useinstanceids), [`useChildIds`](#usechildids), [`useChildren`](#usechildren), [`useComputed`](#usecomputed), [`useTaskPending`](#usetaskpending), [`useReferrerIds`](#usereferrerids), [`useUnionInstance`](#useunioninstance), [`useResolvedId`](#useresolvedid) |

Всё создаётся на уровне модуля, как любые юниты Effector. Свойства, имя
которых начинается с `~`, — внутренние и в публичный API не входят.

## model {#model}

```ts
function model<State extends object, Payloads = {}>(
  config: ModelConfig<State, Payloads>,
): Model<State, Payloads>;
```

Получив функцию, `model` описывает модель с интерфейсом: см.
[model: функция](#model-setup). Этот раздел — о коллекции данных.

Создаёт коллекцию экземпляров, адресуемых по id.

```ts
const Todos = model({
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
| `$state` | `StoreWritable<ModelState<State>>` | `{ ids, instances, aliases }`: единственный записываемый стор модели, у него есть sid. Засевается через [`modelState`](#modelstate) |
| `$instances` | `Store<Record<string, State>>` | экземпляры по настоящему id |
| `$ids` | `Store<string[]>` | id в порядке модели: порядок создания, пока его не поменяли `move` или `set`. Обновляется, только когда меняется набор или порядок |
| `$aliases` | `Store<Record<string, string>>` | алиас → настоящий id |

### Команды

Каждая команда — `EventCallable`. Везде, где принимается id, принимается и
массив id (тип `Ids = string | readonly string[]`), а вместо id подходит
алиас — кроме `create`.

| Команда | Payload | Поведение |
| --- | --- | --- |
| `create` | `{ id, data? }` или массив | создаёт экземпляр из `defaults` и `data`. Существующий id заменяется целиком и остаётся на своём месте. Алиас с таким id убирается: настоящий id всегда важнее |
| `add` | `data`, их массив или ничего | создаёт экземпляры с id, которые модель выдаёт сама, — см. `createId`. Id не повторяются и после удаления; их сообщает `created` |
| `upsert` | `{ id, data? }` или массив | дополняет существующий экземпляр полями `data` или создаёт новый из `defaults` и `data` |
| `set` | массив `{ id, data? }` | заменяет коллекцию списком: экземпляры, которых в нём нет, удаляются, новые создаются, остальные заменяются на `defaults` и `data`. Экземпляр, значения которого не поменялись, сохраняет ссылку; порядок id становится порядком списка. Id берутся как есть, как в `create` |
| `update` | `{ id, data }` | `data` — патч или функция `(state) => State`. Только существующие экземпляры; отсутствующие id сообщаются в `missed` |
| `delete` | `Ids` | удаляет экземпляры и их алиасы. Отсутствующие id пропускаются |
| `rename` | `{ from, to }` | переносит экземпляр на id `to` одним шагом. Он остаётся на своём месте, алиасы переезжают следом, экземпляр, который уже живёт под `to`, заменяется. Отсутствующий `from` сообщается в `missed` |
| `move` | `{ id, to }`, `{ id, before }` или `{ id, after }` | переставляет экземпляр в порядке модели. `to` — позиция, считая без самого экземпляра; за пределами списка — начало или конец. `before` и `after` принимают id другого экземпляра. Отсутствующий экземпляр или ориентир сообщается в `missed` |
| `clear` | — | удаляет все экземпляры и алиасы |
| `alias` | `{ alias, id }` или массив | добавляет алиас; `id` может быть другим алиасом — хранится настоящий id. Пропускается, если цели нет или если существует экземпляр с id `alias`. Существующий алиас переносится на новую цель |
| `unalias` | `Ids` | убирает алиасы; экземпляры остаются |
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
| `created` | `string[]` | экземпляры появились: через `create`, `upsert`, `set` или первую запись при `autoCreate`. Содержит id, которых до записи не было; замена существующего экземпляра сюда не попадает |
| `deleted` | `string[]` | экземпляры удалены через `delete`, `set`, `clear`, линзу или каскад. Содержит настоящие id и следом их алиасы — все id, которые перестали вести к экземпляру |
| `renamed` | `{ from, to }` | `rename` перенёс экземпляр; `from` — настоящий id |
| `applied` | `{ action, changes }` | `update` или событие экземпляра изменили хотя бы один экземпляр. `action` — `'update'` или имя события, `changes` — список `{ id, prev, next }` |
| `missed` | `{ action, ids }` | `update`, `rename`, `move` или событие экземпляра адресованы отсутствующим экземплярам |

Замена или дополнение существующего экземпляра через `create`, `upsert` или
`set` фактов не даёт. `applied` срабатывает на каждый вызов — в
отличие от `sample` с `source`, который видит только последний вызов за
такт. Одна запись даёт не больше одного факта каждого вида: удаление вместе
с каскадом внутри той же модели — это один `deleted`.

### Остальные свойства

| Свойство | Тип | Описание |
| --- | --- | --- |
| `name` | `string` | имя из конфигурации |
| `defaults` | `State` | значения по умолчанию из конфигурации |

## model: функция {#model-setup}

```ts
function model<Api>(
  create: (context: SetupContext) => Api,
  options?: { name?: string; serialize?: 'ignore'; destroyOnRemove?: boolean },
): NamedModel<Api>;
```

Экспериментально. Описывает [модель с интерфейсом](./keyed-models#setup):
`create` создаёт любые юниты и возвращает интерфейс. Пока описание не
запустили, ничего не создаётся. Результат — коллекция, `Keyed<Api>`, а рядом
`single` и `keyed` описания. 

| Параметр | Тип | Описание |
| --- | --- | --- |
| `name` | `string` | уникальное имя: из него строятся sid коллекции. Необязательно, если у плагина Effector в `factories` указан `@effector-tools/models`, или при `serialize: 'ignore'` |
| `serialize` | `'ignore'` | не сериализовать ключи и состояния экземпляров коллекции |
| `destroyOnRemove` | `boolean` | уничтожать юниты экземпляра при `remove`, когда тот же ключ не добавлен больше ни в одном scope. По умолчанию `true`. При `false` юниты остаются до `destroy(key)` |

Без имени, без плагина и с сериализуемой коллекцией члены коллекции бросают
ошибку, работают только `single` и `keyed`. `keyed(name, { serialize, destroyOnRemove })` принимает те же параметры.

| Член `ModelSetup` | Тип | Поведение |
| --- | --- | --- |
| `single(name)` | `(name: string) => Api` | один экземпляр: юниты создаются на месте вызова |
| `keyed(name, options?)` | `(name: string, options?: { serialize?: 'ignore'; destroyOnRemove?: boolean }) => Keyed<Api>` | коллекция экземпляров по ключу |

`create` получает контекст:

| Поле | Тип | Описание |
| --- | --- | --- |
| `key` | `string \| null` | ключ экземпляра; у единственного экземпляра `null` |
| `removed` | `Event<void>` | экземпляр уходит: его убрали из коллекции или завершился эффект, который им владеет; у единственного экземпляра не срабатывает |
| `$active` | `Store<boolean>` | экземпляр есть в коллекции текущего scope; у единственного экземпляра всегда `true` |

Коллекция, `Keyed<Api>`:

| Свойство | Тип | Поведение |
| --- | --- | --- |
| `name` | `string` | имя коллекции |
| `$keys` | `Store<string[]>` | ключи в порядке добавления |
| `$instances` | `Store<Record<string, InstanceState<Api>>>` | состояния экземпляров по ключу; состояние — значения сторов интерфейса |
| `add` | `EventCallable<string \| readonly string[]>` | добавляет экземпляры; существующий ключ пропускается |
| `remove` | `EventCallable<string \| readonly string[]>` | убирает экземпляры; каждый узнаёт об этом по `removed` из своего контекста |
| `removed` | `Event<string[]>` | факт: ключи, которые были в коллекции и убраны |
| `instance(key)` | `(key: string) => Api` | юниты одного экземпляра: их создаёт `add` или первое чтение ключа из `fork({ values })`, дальше они в кэше. Для ключа, юниты которого уничтожены, бросает ошибку |
| `api.<имя>` | `EventCallable<{ key, params } \| { key, params }[]>` | вызываемое событие или эффект интерфейса, адресованные по ключу; ключ, которого нет в коллекции, игнорируется |
| `any.<имя>` | `Event<{ key, payload }>` | событие интерфейса со всех экземпляров |
| `destroy(key)` | `(key: string) => void` | уничтожает юниты экземпляра и его вложенных экземпляров вручную — для коллекции с `destroyOnRemove: false` |
| `effect(handler)` | `(handler: (run, params) => result) => Effect<Params, Result>` | [эффект, который владеет экземпляром](./keyed-models#setup-effect): экземпляр живёт, пока идёт эффект. `run` — это `{ key, api, once, state, signal, call }`. Что происходит при каждом вызове, описано в разделе [Как работает `effect`](./keyed-models#setup-effect-how) |
| `spawn.<имя>(params)` | `(params) => Promise<Done>` | эффект интерфейса, вызванный на [экземпляре, который живёт один вызов](./keyed-models#setup-spawn); вызывают внутри обработчика эффекта |

`run` — что получает обработчик [`effect(handler)`](#model-setup):

| Поле | Тип | Поведение |
| --- | --- | --- |
| `key` | `string` | ключ экземпляра, уникальный для каждого вызова |
| `api.<имя>` | функция | вызываемый юнит экземпляра, привязанный к scope вызова |
| `once(имя)` | `Promise<payload>` | следующее срабатывание события экземпляра; завершается ошибкой с именем `AbortError`, если экземпляр убрали раньше |
| `state()` | `Promise<state \| undefined>` | текущее состояние экземпляра; `undefined`, если его уже убрали |
| `signal` | `AbortSignal` | отменяется, когда экземпляр убирают раньше, чем эффект завершился |
| `call(fn)` | `Promise<result>` | выполняет функцию в scope вызова в любой момент, в том числе после `await` |

- Sid ключей — `effector-models:<name>:keys`, состояний —
  `effector-models:<name>:instances`. Стор экземпляра сериализуется, когда у
  него есть sid; перед ним добавляется `effector-models:<name>:<key>|`.
- `create` должна быть чистой: она вызывается по разу на экземпляр и ещё раз,
  чтобы узнать форму интерфейса.
- Юниты экземпляра общие для всех scope, состояние — нет.
  [Ограничения](./keyed-models#ограничения) перечислены в руководстве.

## modelState {#modelstate}

```ts
function modelState<State>(
  instances: Record<string, State>,
  aliases?: Record<string, string>,
): ModelState<State>;
```

Собирает значение для `$state` из словаря экземпляров — для
`fork({ values })` в тестах и для гидрации. Порядок id — порядок ключей.

```ts
const scope = fork({
  values: [
    [Todos.$state, modelState({ a: { title: 'A', completed: false } })],
  ],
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
  parent: ModelLike<Parent>;
  model: ModelLike<State>;
  key: keyof State; // поле с типом `string` или `string | null`
}): Child<State>;
```

Объявляет, что экземпляры `model` принадлежат экземплярам `parent`.

| Параметр | Описание |
| --- | --- |
| `parent` | модель родителей |
| `model` | модель детей; может быть той же моделью — тогда это дерево |
| `key` | поле ребёнка с id (или алиасом) родителя. Его тип — `string` или `string \| null`; `null` значит «родителя нет» |

| Результат | Тип | Описание |
| --- | --- | --- |
| `model` | `ModelLike<State>` | модель детей |
| `key` | `string` | поле ребёнка с id его родителя |
| `$idsByParent` | `Store<Record<string, string[]>>` | id детей по настоящему id родителя, в порядке модели детей |
| `parent.$aliases` | `Store<Record<string, string>>` | алиасы родителя; ими пользуются хуки |

Поведение:

- удаление родителей и `clear` удаляют их детей; в дереве уходит вся ветка
- `parent.rename` переписывает ключ у детей
- ребёнок, записанный в том же такте уже после удаления родителя, остаётся:
  он относится к новому родителю с тем же id

## normalize {#normalize}

```ts
function normalize(model, spec): { set; upsert };
```

Раскладывает вложенный документ — ответ бэкенда, где дети лежат внутри
родителей, — по моделям одним событием.

```ts
const dishes = child({ parent: Restaurants, model: Dishes, key: 'restaurant' });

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
| `relation` | связь: экземпляры уходят в её модель, а её ключ — поле с id родителя — заполняется сам |
| `id`, `data`, `nested` | как выше; `parentId` здесь всегда строка |
| `recursive` | `true` вместо `id`, `data` и `nested`: дети устроены так же, как этот уровень. Это дерево любой глубины |

| Результат | Тип | Описание |
| --- | --- | --- |
| `set` | `EventCallable<Input[]>` | заменяет содержимое всех моделей, которые затрагивает документ, как `model.set`: пропавшее удаляется, новое создаётся, неизменённое сохраняет ссылку |
| `upsert` | `EventCallable<Input \| Input[]>` | дополняет модели документом, как `model.upsert`; ничего не удаляет |

- Экземпляры появляются в порядке обхода документа: родитель, затем его
  дети.
- Каждая модель получает свою запись по тому же событию. Дерево — одна
  модель на всех уровнях: её экземпляры собираются в один список.
- Тип элемента берётся из аннотации первого аргумента `id`; элементы
  вложенных списков выводятся из него.

## ref {#ref}

```ts
function ref<State extends object, Target>(config: {
  from: ModelLike<State>;
  field: keyof State; // поле с типом `Item | null` или `Item[]`
  to: Target; // модель или объединение
}): Ref<Target>;
```

Поддерживает целостность поля со ссылками. Поле остаётся обычными данными;
результат даёт обратный поиск.

| Параметр | Описание |
| --- | --- |
| `from` | модель, в которой лежат ссылки |
| `field` | поле: одна ссылка (`Item \| null`) или список (`Item[]`). Одиночная ссылка обязана допускать `null` |
| `to` | цель: модель (`Item` — это `string`) или [объединение](#union) (`Item` — это `{ kind, id }`) |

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
function union<Models extends Record<string, ModelLike<any>>>(
  models: Models,
): Union<Models>;
```

Несколько моделей как одна коллекция: экземпляр адресуется парой
`{ kind, id }`, где `kind` — ключ в `models`.

| Свойство | Тип | Описание |
| --- | --- | --- |
| `models` | `Models` | модели в том виде, как их передали |
| `$instances` | `Store<{ [kind]: Record<string, State> }>` | экземпляры каждой модели |
| `$aliases` | `Store<{ [kind]: Record<string, string> }>` | алиасы каждой модели |
| `create` | `EventCallable<{ kind, id, data? } \| Array>` | уходит в `create` модели этого вида |
| `upsert` | `EventCallable<{ kind, id, data? } \| Array>` | уходит в `upsert` |
| `delete` | `EventCallable<{ kind, id } \| Array>` | уходит в `delete` |

Собственного состояния у объединения нет. Чтобы обновить экземпляр или
вызвать его событие, используйте модель его вида или
[`useModel`](#usemodel) в компоненте. Объединение можно передать в
[`ref`](#ref) как цель.

## lens {#lens}

```ts
function lens<State extends object, Payloads>(
  model: Model<State, Payloads>,
): Lens<State, Payloads>;
```

Линза описывает выборку экземпляров. `lens(Model)` выбирает все; методы
ниже сужают выборку и возвращают новую линзу. Подробнее — в
[учебнике](./lenses).

| Метод | Выбирает |
| --- | --- |
| `where((state, id) => boolean)` | экземпляры, для которых условие истинно |
| `where(source, (state, source, id) => boolean)` | то же, со значением источника: стора или объекта со сторами, как в `combine` |
| `only(ids)` | экземпляры с перечисленными id, в порядке модели |
| `sortBy((a, b) => number)` | те же экземпляры в порядке функции сравнения, как в `Array.prototype.sort`; равные остаются в порядке модели. Сама модель не меняется. Тоже принимает источник: `sortBy(source, (a, b, source) => number)` |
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
function computed(model, fn): Computed<Result>;
function computed(model, source, fn): Computed<Result>;
```

Значение, вычисленное для каждого экземпляра модели: цена строки заказа,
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
| `model` | модель или другое вычисляемое значение — всё, у чего есть `$instances`, `$ids` и `$aliases` |
| `source` | необязательный стор или объект со сторами, как в `combine`. Так значение видит другие модели |
| `fn` | `(state, id, get) => Result`, а с источником — `(state, source, id, get) => Result` |

| Результат | Тип | Описание |
| --- | --- | --- |
| `$instances` | `Store<Record<string, Result>>` | значения по id экземпляра |
| `$ids` | `Store<string[]>` | id модели |
| `$aliases` | `Store<Record<string, string>>` | алиасы модели |

- Функция вызывается заново только для изменившихся экземпляров. Смена
  источника вызывает её для всех.
- Результат с теми же полями (сравнение на один уровень) сохраняет ссылку,
  поэтому подписчики не перерисовываются.
- `get(id)` даёт значение другого экземпляра того же вычисления — для
  величин по ветке дерева. Значение, которое читает само себя через `get`,
  бросает ошибку.
- Вычисляемое значение только для чтения: писать в него нечего.
- В React используйте [`useComputed`](#usecomputed) или передайте
  вычисляемое значение в `related` хука [`useModel`](#usemodel).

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

## task {#task}

```ts
function task(model, { effect, map? }): Task<Params, Done, Fail>;
```

Работа над экземпляром модели: эффект, который выполняется для одного
экземпляра, не больше одного запуска на экземпляр.

```ts
const submission = task(Orders, {
  effect: submitOrderFx,
  map: ({ id }, dishes: DishOrder[]) => ({ restaurant: id, dishes }),
});
```

| Параметр | Описание |
| --- | --- |
| `model` | модель, экземплярам которой принадлежит работа |
| `effect` | эффект, который делает работу. В тестах подменяется как обычно, через `fork({ handlers })` |
| `map` | необязательно: `({ id, state, params }) => параметрыЭффекта`. `id` — настоящий id, `state` — экземпляр в момент запуска. Без `map` эффект получает `params` как есть. Параметры запуска приходят и вторым аргументом, поэтому их тип указывают один раз: `({ id }, params: Draft) => …` |

| Поле | Тип | Описание |
| --- | --- | --- |
| `start` | `EventCallable<{ id, params }>` | запускает работу над экземпляром — по id или алиасу. Ничего не делает, пока у экземпляра есть запуск или если такого экземпляра нет. `params` не указывают, если у задачи их нет |
| `$pending` | `Store<{ [id]: true }>` | экземпляры, у которых есть запуск |
| `done` | `Event<{ id, params, result }>` | запуск завершился |
| `failed` | `Event<{ id, params, error }>` | запуск завершился ошибкой |

- Удаление экземпляра снимает его запуск, и результат отбрасывается: не
  срабатывает ни `done`, ни `failed`. Сам эффект продолжает работу.
- `rename` переносит запуск на новый id.
- Несколько вызовов `start` в одном такте обрабатываются все; пропускается
  только повторный `start` занятого экземпляра.
- Задача не отменяет запрос и не пишет оптимистично: для этого есть
  [модель с интерфейсом](./keyed-models#setup).
- В React — [`useTaskPending`](#usetaskpending).

## React

Импортируются из `@effector-tools/models/react`. Хуки работают со scope из
`Provider` пакета `effector-react`. Везде, где принимается id, подходит и
алиас; `null` и `undefined` означают «экземпляра нет».

### useModel {#usemodel}

```ts
function useModel(model, id, related?): ModelView & RelatedValues;
function useModel(union, ref): UnionModelView | undefined;
```

Всё про один экземпляр одним хуком.

| Аргумент | Описание |
| --- | --- |
| `model` | модель |
| `id` | `string \| null \| undefined` |
| `related` | необязательный объект, значения которого — связь [`child`](#child) (даёт id детей) или [`childrenOf`](#childrenof) (даёт детей или выбранное из них значение) или значение [`computed`](#computed) (даёт значение этого экземпляра). Ключи `id`, `exists`, `state`, `events`, `update` и `remove` заняты. Набор ключей должен быть постоянным между рендерами |

| Поле | Тип | Описание |
| --- | --- | --- |
| `id` | `string \| null` | настоящий id, даже если передан алиас |
| `exists` | `boolean` | существует ли экземпляр |
| `state` | `State \| undefined` | экземпляр |
| `events.<имя>` | `(payload) => void` | события экземпляра, привязанные к id и scope |
| `update` | `(data) => void` | патч или функция, как в `model.update` |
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

Для `related` в `useModel`: дети экземпляра или выбранное из них значение —
сумма, счётчик. Передавайте стабильный `selector` (объявленный вне
компонента), чтобы не было переподписок.

### useInstance {#useinstance}

```ts
function useInstance(model, id): State | undefined;
function useInstance(model, id, selector, isEqual?): Selected;
```

Один экземпляр или выбранное из него значение. Компонент подписан только на
свой экземпляр. `selector` получает `undefined`, когда экземпляра нет;
`isEqual` по умолчанию — `Object.is`.

### useInstanceIds {#useinstanceids}

```ts
function useInstanceIds(model): string[];
```

Id экземпляров модели. Перерисовывает, только когда меняется их набор или
порядок. Принимает всё, у чего есть `$ids`, — модель или [линзу](#lens).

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

### useTaskPending {#usetaskpending}

```ts
function useTaskPending(task, id): boolean;
```

Есть ли у [задачи](#task) запуск для экземпляра — по id или алиасу. Компонент
перерисовывается, только когда меняется ответ для его экземпляра.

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
function useResolvedId(model, id: string): string;
function useResolvedId(model, id: string | null | undefined): string | null;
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

function useModel(model, id: MaybeAccessor<Id>, related?): ModelView & RelatedValues;
function useModel(union, ref: MaybeAccessor<Ref>): () => UnionModelView | undefined;
function useInstance(model, id: MaybeAccessor<Id>, selector?, isEqual?): () => Selected;
```

| | React | Solid |
| --- | --- | --- |
| id, id родителя, ссылка | значение | значение или функция, которая его читает |
| `useModel(model, id, related?)` | объект, новый при каждом изменении | один объект; его свойства отслеживаются при чтении, как у `props` |
| `useModel(union, ref)` и остальные хуки | значение | функция чтения |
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
function useModel(model, id: MaybeRefOrGetter<Id>, related?): ModelView & RelatedValues;
function useModel(union, ref: MaybeRefOrGetter<Ref>): ComputedRef<UnionModelView | undefined>;
function useInstance(model, id: MaybeRefOrGetter<Id>, selector?, isEqual?): ComputedRef<Selected>;
```

| | React | Vue |
| --- | --- | --- |
| id, id родителя, ссылка | значение | значение, ref или функция |
| `useModel(model, id, related?)` | объект, новый при каждом изменении | один обычный объект; его свойства отслеживаются при чтении |
| `useModel(union, ref)` и остальные хуки | значение | `ComputedRef` |
| действия | привязаны к id рендера | читают id в момент вызова |
| набор ключей в `related` | должен быть постоянным | фиксируется при вызове |

`ComputedRef` меняется ровно тогда, когда хук React вызвал бы перерисовку.

## Типы

| Тип | Описание |
| --- | --- |
| `Model<State, Payloads>` | результат `model` |
| `ModelSetup<Api>`, `Keyed<Api>` | модель, описанная функцией, и её коллекция по ключу: см. [model: функция](#model-setup) |
| `SetupContext` | что получает функция описания: `{ key, removed, $active }` |
| `SpawnApi<Api>` | тип `spawn` коллекции |
| `NamedModel<Api>` | результат `model(create, options?)`: `Keyed<Api>` с `single` и `keyed` |
| `SetupOptions`, `KeyedOptions` | параметры `model(create, options)` и `keyed(name, options)` |
| `Run<Api>` | экземпляр, поднятый на время эффекта, — каким его видит обработчик |
| `InstanceState<Api>` | состояние экземпляра: значения сторов его интерфейса под теми же именами |
| `KeyedApi<Api>`, `KeyedEvents<Api>` | типы `api` и `any` коллекции |
| `ModelApi` | ограничение на интерфейс: объект любых юнитов |
| `ModelConfig<State, Payloads>` | аргумент `model` |
| `ModelLike<State>` | часть модели, нужная связям: подходит модель с любыми событиями экземпляра |
| `ModelState<State>` | `{ ids: string[]; instances: Record<string, State>; aliases: Record<string, string>; lastId?: number }`. `lastId` — номер последнего id, выданного через `add`, — появляется с первым `add` |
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
| `StateOf<M>` | тип экземпляра модели: `StateOf<typeof Todos>` |
| `Union<Models>`, `UnionModels` | результат и аргумент `union` |
| `UnionRef<Models>` | `{ kind, id }` для каждого ключа объединения |
| `UnionCreateParams<Models>` | `{ kind, id, data? }` для каждого ключа объединения |
| `UnionInstances<Models>` | значение `union.$instances` |
| `Lens<State, Payloads>`, `FieldLens<Value>` | результат `lens` и `lens.field` |
| `Computed<Result>`, `ComputedTarget<State>`, `ComputedGet<Result>` | результат `computed`, то, над чем оно строится, и тип `get` |
| `LensSource`, `LensSourceValue<Source>` | источник линзы — стор или объект со сторами — и его значение |
| `ModelView`, `UnionModelView`, `UnionInstance`, `ChildrenSpec` | результаты хуков; экспортируются из `/react` |

`StateOf` даёт тип экземпляра, не объявляя его отдельно:

```ts
type Todo = StateOf<typeof Todos>;
```
