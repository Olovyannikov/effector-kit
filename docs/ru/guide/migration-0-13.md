# Обновление Models

## С версии 0.13 на единый API {#object-migration}

Этот раздел описывает текущую ветку разработки. Оставайтесь на 0.13, пока не перенесёте всех потребителей коллекций. Вход `/legacy` поддерживает только API процессов из 0.12.

| 0.13 | Замена |
| --- | --- |
| `collection({ name, defaults, events })` | `model(defaults, events, { name })` |
| `Todos.events.toggled`, `Todos.at(id).events.toggled` | `Todos.toggled`, `Todos.instances.at(id).toggled` |
| `Todos.create({ id, data })`, `Todos.add(data)` | `Todos.instances.create({ id, payload: data })`, `Todos.instances.addFx({ payload: data })` |
| `Todos.$instances`, `Todos.$ids`, `Todos.$state` | `Todos.instances.$state`, `Todos.instances.$ids`, `Todos.instances.$snapshot` |
| `lens(Todos).where(fn)` | `Todos.instances.filter(fn)` |
| `child({ parent, children, key })` | `child({ parent, children, field: key })` |
| `useInstance`, `useCollection`, `useUnionInstance` | `useModel` |
| `useChildIds`, `useReferrerIds`, `useComputed` | `useStoreMap`, `useUnit` |
| `Collection`, `CollectionState`, `Lens` | `ObjectModel`, `ObjectSnapshot`, `Selection` |

Повторный `create` пропускает существующий id. Для изменения используйте `upsert` или передайте полное новое значение. События `created` и `deleted` приходят отдельно на каждый id. Весь массив сгенерированных id доступен в `addFx.doneData`. Замените `autoCreate` явным `upsert`, а `applied` и `missed` при необходимости — событиями приложения. При `renamed` обновляйте выбранный id. Перед переходом замените алиасы в сохранённых ссылках на реальные id. После переименования старый id перестаёт работать.

### Функциональные модели и интерфейс

| Раньше | Теперь |
| --- | --- |
| `Notes.edited`, `note.edited` | `Notes.outputs.edited`, `note.outputs.edited` |
| `project.Tasks` | `project.instance.models.Tasks` |
| `instances.reset()` | `instances.resetAll()` |

Переименуйте поле `outputs`, если оно есть в описании. Для одной привязки сохраните `instance.reset()`. Вынесите общие для разных скоупов привязки на уровень модуля. Используйте `at`, чтобы следовать за адресом после удаления и повторного создания. Команды из UI перестают действовать после удаления и восстановления. До загрузки старых снимков замените сохранённые значения с сигналами на производные сторы или кодеки приложения.

## Перенос снимков {#snapshots}

Используйте одинаковые сборки на сервере и клиенте. У коллекции с именем `todos` был SID `effector-models:todos`. Для гидратации из старых данных укажите этот SID целиком как новое имя. При чтении алиасы игнорируются, пропущенный счётчик начинается с нуля. Для явного восстановления преобразуйте снимок.

```ts
import { model as defineModel } from '@effector-tools/models'

const Tasks = defineModel({ title: '' }, {}, { name: 'effector-models:todos' })
function restoreTasks(old: {
  ids: string[]
  instances: Record<string, { title: string }>
  lastId?: number
}) {
  const { ids, instances, lastId = 0 } = old
  Tasks.instances.restore({ ids, instances, lastId })
}
```

Если клиенту 0.13 нужно прочитать новый снимок объектной модели, передайте `{ ...snapshot, aliases: {} }` под старым SID. Сохраните счётчик и порядок id. Для функциональных моделей сохраните SID корня и имена полей, затем вызовите `instances.activate` перед гидратацией UI. Проверяйте версии отдельно.

## С версии 0.12 на 0.13

## Чем заменить `single` {#single}

Если вам нужен один постоянный набор юнитов Effector, вынесите их в функцию и вызовите её один раз на уровне модуля. Так сохранится прямой доступ к сторам и эффектам.

```ts
import { createEvent, createStore } from 'effector'
import { model } from '@effector-tools/models'

function describeEditor() {
  const edit = createEvent<string>()
  const $text = createStore('').on(edit, (_, text) => text)
  return { text: $text, edit, edited: edit.map(text => text) }
}

const editor = describeEditor()
editor.edit('Draft')
```

Если нужно удалять редактор или читать его через [`useModel`](./api#usemodel), используйте один фиксированный id. Привязку объявите один раз. Экземпляр создавайте при открытии редактора в нужном scope.

```ts
const Editors = model(describeEditor)
const main = Editors.instances.at('main')

Editors.instances.create({ id: 'main' })
main.edit('Draft')
Editors.instances.delete('main')
```

## Чем заменить `keyed` {#keyed}

Вместо `Editor.keyed('editors')` используйте объявление `Editors` выше. Если нужна ещё одна независимая модель, вызовите `model(describeEditor)` ещё раз.

| 0.12 | 0.13 |
| --- | --- |
| `Editors.create(['a', 'b'])` | `Editors.instances.create([{ id: 'a' }, { id: 'b' }])` |
| `Editors.delete('a')` | `Editors.instances.delete('a')` |
| `Editors.instance(id).edit` | `Editors.instances.at(id).edit` |
| `Editors.$ids` | `Editors.instances.$ids` |
| `Editors.$instances` | `Editors.instances.$state` |
| `Editors.events.edit` | `Editors.edit` |
| `Editors.at($id).events.edit` | `Editors.instances.at($id).edit` |
| `Editors.at($id).$state` | `Editors.instances.at($id).instance.$state` |
| `Editors.emitted.edited` | `Editors.outputs.edited` |
| `createEffect(p => Exports.spawn.runFx(p))` | `spawn(Exports.runFx)` |
| `Payments.effect(handler)` | `spawn(Payments.payFx)` |

Перенесите асинхронную операцию в локальный эффект модели, например `payFx` в [Food](./examples#заказ-еды). Для отмены передайте `$signal` через `attach`. Для диалога достаточно двух событий. В [Notes](./examples#заметки-оптимистичное-создание) запрос на удаление открывает диалог, а ответ закрывает его.

## Проверьте подписки {#events}

Подписка на `Editors.edit` видит попытку отправки команды, даже если id неизвестен. Чтобы сохранить поведение `Editors.emitted.edit`, верните из описания `edited: edit.map(text => text)`, как в примере выше, и подпишитесь на `Editors.outputs.edited`. Оно сообщит о каждом локальном событии и передаст id. Подробнее о [командах и событиях](./models#commands).

Теперь `Editors.instances.deleted` передаёт по одному `{ id, state }` для каждого удалённого активного экземпляра. Раньше в `Editors.deleted` приходил массив id. Уберите `destroyOnDelete` и вызовы `destroy`. Рантайм освобождает юниты при удалении экземпляра.

Замените `SetupContext` на [`Context<T>`](./api#model). Читайте начальные данные из `created`, передавайте их через `instances.create({ id, payload })`. Для отмены используйте `$signal`. Разделение по scope происходит автоматически. Уберите фильтры `$active`, если они служили только для этого. Временные экземпляры запускайте через [`spawn`](./api#spawn).

## Обновите SSR и сохранённые данные {#ssr}

Формат снимков 0.12 несовместим с новым. Обновляйте клиент и сервер вместе. Разделите кеш по версиям или сбросьте старые снимки. Для сохранения дерева каждому корню нужен стабильный SID. Если плагин Effector его не генерирует, укажите имя при объявлении модели, например `model(describeEditor, { name: 'editors' })`. После `fork({ values })` и до гидратации интерфейса [активируйте сохранённые экземпляры](./models#ssr).

## Как временно сохранить ядро 0.12 {#legacy}

Если коду нужно читать прежние снимки, явно поменяйте импорт.

```ts
import { model as legacyModel } from '@effector-tools/models/legacy'

const OldEditors = legacyModel(describeEditor, { name: 'old-editors' })
OldEditors.create('a')
OldEditors.events.edit({ id: 'a', payload: 'Draft' })
```

Чтобы прочитать старый снимок, сохраните исходное имя модели или SID фабрики. Этот вход экспортирует прежнюю модель и её типы. Если SID назначает плагин, добавьте `@effector-tools/models/legacy` в `factories`. Адаптеры интерфейса 0.13 ожидают новую модель. Переводите компоненты вместе с моделями, которые они читают. Автоматической конвертации снимков нет.
