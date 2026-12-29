# Модели

Одна заметка уже сохраняется, пока другая ещё загружается. У каждой свой текст, запрос и момент удаления. Опишите эту логику один раз через [`model`](./api#model). Для каждого id в пределах scope будет свой набор юнитов Effector.

Для однотипных данных, например меню в [Food](./examples#заказ-еды), используйте [объектную модель](./collections). Экземпляры разделяют один стор и могут иметь связи.

[Зачем нужны модели](./why-models) · [Сравнение двух форм](./api#comparison) · [Переход с 0.13](./migration-0-13#object-migration)

## Установка

```bash
pnpm add @effector-tools/models effector
# React bindings
pnpm add effector-react react
# Solid bindings
pnpm add effector-solid solid-js
# Vue bindings
pnpm add effector-vue vue
```

Если у вас версия 0.12, см. [переход на 0.13](./migration-0-13).

## Описание модели {#setup}

Укажите тип начальных данных в [`Context<T>`](./api#model). Каждый вызов описания создаёт юниты для одного id в одном scope. Возвращайте одинаковый набор полей с теми же видами юнитов. Если начальных данных нет, опустите аннотацию и создавайте экземпляр через `{ id }`.

```ts
import { createEvent, createStore, sample } from 'effector'
import { model, spawn, type Context } from '@effector-tools/models'

const Notes = model(({ created, reset }: Context<string>) => {
  const edit = createEvent<string>()
  const $text = createStore('')
    .on(created, (_, text) => text)
    .on(edit, (_, text) => text)
    .reset(reset)
  return { text: $text, edit, edited: edit.map(text => text) }
})

Notes.instances.create([
  { id: 'a', payload: 'Draft' },
  { id: 'b', payload: 'Plan' },
])
Notes.edit({ id: 'a', payload: 'Ready' })
```

В `Notes.instances.$ids` лежат активные id по порядку, в `Notes.instances.$state` — значения возвращённых сторов по id. Здесь это `{ a: { text: 'Ready' }, b: { text: 'Plan' } }`. Для удаления вызовите `Notes.instances.delete('a')` или передайте массив id.

Повторное создание активного id ничего не меняет. Новые экземпляры из одной пачки становятся видны вместе. Если описание выбросит ошибку, библиотека откатит всю пачку и сообщит об ошибке через `instances.createFailed`. Описание должно быть синхронным. Внешнюю работу запускайте по событию, поскольку откат графа не может отменить уже отправленный HTTP-запрос.

### Модель без сторов {#setup-stateless}

Модель может возвращать только команды и производные события. Каждый активный id по-прежнему присутствует в `instances.$ids`, а в `instances.$state` ему соответствует пустой объект.

### Один экземпляр по id {#setup-at}

```ts
const $selected = createStore<string | null>('a')
const note = Notes.instances.at($selected)
const $draft = note.instance.$state
note.edit('Final')
```

В `at` можно передать и строку. Объявите привязку один раз. Каждая команда читает текущий id. При пустом выборе состояние равно `null`, команда пропускается. Если удалить экземпляр и создать заново с тем же id, привязка будет работать с новым экземпляром. Для коллекций используйте [`Todos.instances.at(id)`](./collections#at).

В разрабатываемой версии `note.instance.reset()` отправляет локальное событие `reset`. В этом примере `$text` вернётся к пустой строке. Остальные сторы сохраняют свои значения, если для них не задана реакция на `reset`. Для нескольких заметок вызовите `Notes.instances.reset(['a', 'b'])`, для всех — `Notes.instances.resetAll()`.

Если id заранее неизвестен, `Notes.instances.addFx({ payload: 'Draft' })` вернёт промис с массивом выданных id. Для двух заметок передайте `[{ payload: 'Draft' }, { payload: 'Plan' }]`. При ошибке создания эффект отклонит весь пакет.

<a id="setup-emitted"></a>

### Команды и события экземпляров {#commands}

```ts
const logged = createEvent<{ id: string; payload: string }>()
sample({ clock: Notes.outputs.edited, target: logged })

Notes.edit({ id: ['a', 'b'], payload: 'Shared' })
Notes.edit([{ id: 'a', payload: 'A' }, { id: 'b', payload: 'B' }])
```

Вызываемое событие или эффект становится командой. Подписчик `Notes.edit` увидит попытку даже для отсутствующего id. Для наблюдения за доставкой верните производное событие, как `edited`. Каждое локальное срабатывание попадёт в `Notes.outputs.edited` с `{ id, payload }`. В `note.outputs.edited` придёт только текст. На оба события можно подписаться до первого создания.

### Общие события и сторы {#shared-units}

Экземпляр владеет юнитами, созданными в его описании. Общие редьюсеры приложения объявляйте вне модели. Если на общее событие должен отреагировать каждый активный экземпляр, создайте локальное событие через `sample`.

```ts
const reportRequested = createEvent()
const $openIds = createStore<string[]>([]).on(reportRequested, () => [])

const Editors = model(({ id }) => {
  const reported = sample({ clock: reportRequested, fn: () => id })
  $openIds.on(reported, (ids, editorId) => [...ids, editorId])
  return {}
})

Editors.instances.create([{ id: 'a' }, { id: 'b' }])
reportRequested() // ['a', 'b']
Editors.instances.delete('a')
reportRequested() // ['b']
```

Здесь `reportRequested` очищает предыдущий отчёт. Каждый открытый редактор добавляет свой id через собственное событие `reported`. При удалении редактора его подписка снимается. Повторный вызов `$openIds.on(reportRequested, ...)` внутри описания заменил бы общий редьюсер ещё до того, как рантайм смог бы изолировать подписку.

### В компоненте {#setup-component}

```tsx
import { useModel } from '@effector-tools/models/react'

function Editor({ id }: { id: string }) {
  const note = useModel(Notes, id)
  if (!note) return null
  return <input value={note.text} onChange={e => note.edit(e.target.value)} />
}
```

[`useModel`](./api#usemodel) привязывает команды к scope компонента и выбранному id. Если экземпляр отсутствует или ещё не активен, результат равен `null`. Производные события и вложенные модели доступны через `instances.at(id)`.

В версии для разработки у обеих форм модели есть `instance.id`, `instance.reset()` и `instance.delete()`. Для объектной модели доступны также `instance.update(patch)` и `instance.rename(to)`. Для [объединения](./api#union) передайте ссылку `{ kind, id }` и проверьте `view.kind`, чтобы получить поля и команды выбранной модели.

В Solid результат читается через функцию, в Vue через `.value`. Для SSR используйте провайдер и `useModel(Model, id, { forceScope: true })`. Сохранённая команда относится к исходному экземпляру даже при смене выбора, размонтировании и переименовании. После удаления или успешного восстановления она перестаёт действовать, даже если тот же id сразу заняли снова.

```ts
import { useModel as useSolidModel } from '@effector-tools/models/solid'
import { useModel as useVueModel } from '@effector-tools/models/vue'

function useSolidReset(id: () => string | null) {
  const note = useSolidModel(Notes, id)
  return () => note()?.instance.reset()
}

function useVueReset(id: () => string | null) {
  const note = useVueModel(Notes, id)
  return () => note.value?.instance.reset()
}
```

### Эффект, который владеет экземпляром {#setup-effect}

Используйте [`spawn`](./api#spawn), когда у каждого вызова должно быть своё состояние на экране. Опишите работу внутри модели и верните локальный эффект. `spawn` создаёт временный экземпляр, запускает в нём эффект и удаляет экземпляр после завершения.

#### Один вызов {#setup-spawn}

`exportFx` — обычный эффект Effector с `done`, `fail` и `pending`. Он принимает те же параметры, что и `runFx`, и возвращает его результат.

```ts
import { createEffect } from 'effector'

type Report = { title: string; text: string }

const Exports = model(({ created }: Context<string>) => {
  const $title = createStore('').on(created, (_, title) => title)
  const runFx = createEffect(({ text }: Report) => new Blob([text]))
  return { title: $title, pending: runFx.pending, runFx }
})

const exportFx = spawn(Exports.runFx, {
  payload: report => report.title,
})
```

По умолчанию экземпляр создаётся с параметром эффекта. Здесь `created` ожидает строку, поэтому `payload` выбирает заголовок. В локальный эффект по-прежнему приходит весь отчёт.

#### Свой ключ {#setup-effect-key}

По умолчанию каждый вызов получает новый id. Чтобы запускать только один экспорт для каждого заголовка, добавьте `key: report => report.title` рядом с `payload`. Если ключ занят активным или сохранённым экземпляром, вызов завершится с `KeyTakenError`.

#### Завершение и отмена {#setup-effect-how}

Если обработчик `instances.created` синхронно удалит экземпляр или его родителя, `spawn` завершится с `AbortError`. Локальный эффект в этом случае даже не запустится.

Ключ освобождается до срабатывания `exportFx.done` или `exportFx.fail`. Удаление запущенного экземпляра прерывает сигнал из `$signal` и отклоняет внешний вызов с `AbortError`. Передайте сигнал в запрос через `attach`. Если запрос игнорирует отмену, `allSettled` продолжит ждать его завершения.

Эффект `spawn`, созданный внутри описания модели, принадлежит этому экземпляру. При удалении экземпляра его дочерние задачи отменяются. Повторный вызов сохранённого эффекта завершится с `AbortError`, даже если создать родителя с тем же id.

Эффект и привязка к дочерней модели могут принадлежать разным экземплярам. Сохраняйте ссылки на скоупы обоих владельцев. Как только начнётся удаление любого из них или сборщик мусора освободит его скоуп, новые вызовы завершатся с `AbortError` до создания временного экземпляра. Это касается и вызовов из обработчика `abort`.

В [Notes](./examples#заметки-оптимистичное-создание) время жизни диалога определяют действия пользователя. Диалог открывается через `instances.create`, а ответ закрывает его через `instances.delete`. В [Food](./examples#заказ-еды) сторы отслеживают ход локальных эффектов через `.on`.

<a id="setup-effect-queries"></a>

### Запрос внутри модели {#setup-queries-inside}

Вынесите общий транспорт в эффект и привяжите его к id через `attach`. Так у каждого товара будут свои данные, статус и ошибка.

```ts
import { attach } from 'effector'
import { createQuery as createFarfetchedQuery } from '@farfetched/core'
import { createQuery } from 'effector-refetch'

interface Details { id: string; title: string }
const fetchDetailsFx = createEffect<string, Details>()

const Products = model(({ id }) => {
  const detailsQuery = createFarfetchedQuery({
    effect: attach({ effect: fetchDetailsFx, mapParams: () => id }),
  })
  return {
    details: detailsQuery.$data,
    loading: detailsQuery.$pending,
    failed: detailsQuery.$failed,
    load: detailsQuery.start,
  }
})

const Articles = model(({ id }) => {
  const detailsQuery = createQuery({
    effect: attach({ effect: fetchDetailsFx, mapParams: () => id }),
  })
  return {
    details: detailsQuery.$data,
    loading: detailsQuery.$pending,
    load: detailsQuery.start,
  }
})
```

Задайте обработчик `fetchDetailsFx` через `.use` или `fork({ handlers })`. Вызовите `Products.instances.create({ id: 'a' })`, затем `Products.load({ id: 'a' })`.

### Вложенность {#setup-nesting}

```ts
const Projects = model(() => {
  const Tasks = model(() => ({ done: createStore(false) }))
  return { Tasks }
})

const project = Projects.instances.at('p')
Projects.instances.create({ id: 'p' })
project.instance.models.Tasks.instances.create({ id: 't' })
Projects.instances.delete('p')
```

Каждый проект владеет моделями, синхронно объявленными внутри его описания, включая приватные. При удалении проекта удаляются и его задачи. В соседнем проекте может быть своя задача `t`.

Для работы в нескольких скоупах используйте `project.instance.models.Tasks`. Локальная модель `Tasks` внутри описания принадлежит одному проекту в одном скоупе. В другом скоупе её команды пропускаются, а `addFx` и `spawn` завершаются с ошибкой `AbortError`.

Объявляйте общие привязки на уровне модуля. Привязки, выборки и индексы, созданные экземпляром, принадлежат его скоупу. В другом скоупе проекции пусты. Попытка вызова видна подписчикам, но селекторы и записи пропускаются. Глобальный граф считается отдельным контекстом. Дочерние `addFx` и `spawn` отклоняются с `AbortError`.

Если один экземпляр создал выборку, а другой уточнил её через `filter` или `sortBy`, удаление любого из них блокирует запись через уточнённую выборку. Это правило действует для общих и приватных моделей. Если `at($id)` получает идентификатор из `$ids` этой выборки, привязка тоже перестаёт принимать команды и получать `instance.deleted` при последующих удалениях.

Команда с `batch: false` читает актуальный id. Повторный вызов `at` с той же строкой или тем же стором у одного интерфейса и владельца возвращает ту же привязку. Второй обработчик `.on` у того же стора на то же событие заменит первый.

После удаления экземпляра, который создал селектор, прекратите использовать зависящие от него привязки и выборки. Они могут показывать последнее значение. Команды через них пропускаются, а дочерние `addFx` и `spawn` завершаются с ошибкой `AbortError`. Если селектор должен пережить экземпляр, объявите его на уровне модуля. Прямой вызов локального эффекта, сохранённого из описания, тоже отклоняется в другом скоупе или после удаления. Для обращения к новому экземпляру с тем же id используйте команду модели.

При удалении или откате экземпляры отписываются от общих событий до первого обработчика `abort`. К этому моменту команды через их привязки и выборки уже заблокированы, даже если `at($id)` использует общий стор или у `filter` нет реактивного источника. Селектор закрываемого экземпляра нельзя использовать для записи, даже если обработчик впервые читает `$ids`. Локальные обработчики `deleted` по-прежнему могут прочитать последние значения привязок.

То же правило действует для команд, которые `.api()`, `union` и `normalize` добавляют внутри описания. Как только начнётся удаление владельца или сборщик мусора освободит его скоуп, эти команды перестанут менять общие модели. Нормализатор также пропустит вызовы `id` и `data`. Команды, унаследованные от исходной модели, сохраняют свой срок жизни.

Связь, объявленная внутри экземпляра, поддерживает ссылки только в его скоупе и до его удаления. Общие связи объявляйте на уровне модуля.

В Effector `createWatch` без параметра `scope` наблюдает за всеми скоупами. Чтобы ограничить подписку, передайте нужный скоуп явно.

Ещё до создания проекта `project.instance.models.Tasks.map` обращается к дочерней команде с именем `map`. Производное событие `note.outputs.edited` с первого обращения доступно только для подписки. Первая успешная партия экземпляров закрепляет имена и виды публичных полей для всех скоупов.

Если привязка выбирает первую задачу, после её удаления выбор может перейти к следующей. Привязка всё равно получит `instance.deleted` и производные события от `deleted` удалённой задачи.

Во всём дереве моделей для одного пакета действует выбор до удаления. Например, если проект сбрасывает выбранную задачу по своему событию `deleted`, привязки внутри и снаружи проекта всё равно сообщат об удалении одной и той же задачи. Это правило действует и тогда, когда выбор меняет обработчик `abort` или выбранный id зависит от соседней модели.

<a id="тесты-и-ssr"></a>
<a id="серверный-рендеринг"></a>

## Тесты и SSR {#ssr}

Параметр `name` необязателен. Чтобы `serialize` включил модель в снимок, корню нужен стабильный SID. Задайте уникальное `name`, как у `Drafts` ниже, или добавьте `@effector-tools/models` в `factories` плагина Effector для Babel или SWC.

```ts
import { allSettled, fork, serialize } from 'effector'

const Drafts = model(
  ({ created }: Context<string>) => ({
    text: createStore('').on(created, (_, text) => text),
  }),
  { name: 'drafts' },
)

const server = fork()
await allSettled(Drafts.instances.create, {
  scope: server, params: { id: 'a', payload: 'Draft' },
})
const values = JSON.parse(JSON.stringify(serialize(server)))
const client = fork({ values })
await allSettled(Drafts.instances.activate, { scope: client })
client.getState(Drafts.instances.$state).a?.text // 'Draft'
```

`serialize: 'ignore'` исключает модель или стор из снимка. Временные экземпляры всегда пропускаются.

Один SID корня хранит `{ ids, instances, lastId? }` для всего дерева. В записи есть `state` для возвращённых исходных сторов, `private` для приватных сторов с SID и при необходимости `children` для вложенных моделей. Производные значения вычисляются заново. Сохраняйте имена полей и SID приватных сторов стабильными. Для [запроса Farfetched](#setup-queries-inside) укажите `name: 'details'` в `createFarfetchedQuery`, чтобы приватные сторы запроса получили стабильные SID.

Проверяйте сохранение через запись и чтение JSON. При активации создаются новые сигналы отмены. Формируйте значения с сигналами в производных сторах, например `combine({ title: $title, signal: $signal })`. Если сигнал хранится внутри значения исходного стора, задайте кодек или исключите стор через `serialize: 'ignore'`. Значения из старых снимков `sample` мигрирует приложение.

Чтение сторов оставляет сохранённые экземпляры неактивными. До гидратации интерфейса вызовите `activate`. Адресная команда тоже активирует сохранённый экземпляр. Удаление неактивного id убирает его из снимка без вызова описания. Восстановление идёт от детей к родителю. Запускайте начальные запросы по `created`, чтобы при `restored` использовать сохранённый результат.

Если активация дочернего экземпляра завершается ошибкой, корневой экземпляр остаётся неактивным. В `restoreFailed` придут его id, путь к дочернему экземпляру и ошибка. Это правило действует и тогда, когда активацию запустил обработчик `restored` соседней модели. Если ошибку вызвала адресная команда или `reset`, она не дойдёт до остальных экземпляров этого дерева, даже если они уже запустились. Остальные корневые экземпляры восстановятся независимо, а повторная активация попробует снова загрузить оставшиеся.

### Ограничения

Рантайм обращается к внутренним структурам графа и scope Effector. Проверки совместимости охватывают 23.4.4, 23.5.0 и 23.5.2. При переходе на другую версию проверьте её отдельно. При удалении освобождайте внешние ресурсы и снимайте ручные подписки. Для больших списков однотипных данных используйте [объектные модели](./collections).

На Node 24.11.1 с Effector 23.5.2 команда `pnpm bench:memory` показала около 54 КиБ на экземпляр со стором и событием, 85 КиБ с эффектом, 167 КиБ для Submission, 889 КиБ для запроса Farfetched и 1 703 КиБ для effector-refetch. Перед выбором размера списка измерьте свои описания.

## Примеры

В [заметках](./examples#заметки-оптимистичное-создание) редактор сохраняет выбранный черновик, в [экспортах](./examples#экспорты-процесс-как-модель) можно отменить запущенный эффект, а в [заказе еды](./examples#заказ-еды) оплата вложена в оформление заказа.

## Переход с 0.12 {#migration}

В [руководстве по переходу на 0.13](./migration-0-13) разобраны один экземпляр, несколько id, команды и снимки SSR. Для `@effector-kit/models` есть [отдельное руководство](./from-effector-kit).
