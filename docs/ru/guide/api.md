# Справочник по API: модели

В следующей версии с несовместимыми изменениями доступны `model`, `spawn`, `KeyTakenError`, `child`, `ref`, `union`, `normalize` и `computed`. Адаптеры экспортируют `useModel`. [Переход с 0.13](./migration-0-13#object-migration).

## Как выбрать форму модели {#comparison}

Для данных в общем сторе используйте [model(initial, reducers, options)](./collections). Для отдельного графа на экземпляр — [model(describe, options)](./models). Обе формы поддерживают `instances.at(id)`, `create`, `addFx`, `delete`, `reset` и четыре стора ниже.

## model {#model}

См. [описание модели](./models#setup) и [команды и события](./models#commands).

```text
function model<A, C = void>(
  describe: (context: Context<C>) => A,
  options?: { name?: string; serialize?: 'ignore'; createId?: (index: number) => string },
): Model<C, A>
```

`C` — данные при создании. В `A` возвращайте локальные сторы, события, эффекты и вложенные модели. Зарезервированы `instances`, `instance`, `outputs`, `then`, `toJSON` и `@@unitShape`. В контексте есть `id: string`, `created: Event<C>`, `reset`, `restored` и `deleted` (все три типа `Event<void>`), `$signal: Store<AbortSignal>`.

`name` необязателен. При [сериализации](./models#ssr) корневая модель использует `name` или SID, который сгенерировал плагин Effector.

| Поле | Поведение |
| --- | --- |
| `instances.create` | Принимает `{ id, payload }` или массив таких записей. Если `C` допускает `undefined`, можно опустить `payload`. |
| `instances.delete` | Принимает строковый id или массив id. |
| `instances.$ids` | Активные id по порядку. |
| `instances.$state` | Стор со значением `Record<string, Row<A>>`. |
| `instances.addFx` | Принимает `{ payload }` или массив таких записей. Возвращает `string[]` в порядке входных данных. Аргумент можно опустить, если `C` допускает `undefined`. |
| `instances.reset(idOrIds)` | Активирует и сбрасывает выбранные экземпляры. |
| `instances.resetAll()` | Сбрасывает все экземпляры. |
| `instances.$items`, `instances.$count` | Состояния активных экземпляров в порядке `$ids` и их количество. |
| `instances.created` | `Event<{ id: string; payload: C; state: Row<A> }>` |
| `instances.activate` | Восстанавливает оставшиеся сохранённые id в этом scope. |
| `instances.restored`, `instances.deleted` | Оба передают `{ id, state }`. |
| `instances.createFailed`, `instances.restoreFailed` | Оба передают `{ id, error, path }`. У каждого элемента пути есть `model` и `id`. |
| `instances.at(id)` | Привязка по строке или `Store<string \| null>`. См. [выбор экземпляра](./models#setup-at). |

Вызываемые события и эффекты становятся командами. Список id обрабатывается в порядке первого появления каждого id. В массиве команд повторы сохраняются. Поле `payload` можно опустить, если тип допускает `undefined`. Подпишитесь на `Model.outputs.name` для получения `{ id, payload }` или на `binding.outputs.name` для получения самого значения. Дочерние модели находятся в `binding.instance.models`. Доступны `instance.$id`, `instance.$state`, `instance.created` с данными создания, `instance.restored` и `instance.deleted` с состоянием.

При удалении вложенной записи до активации модель проверяет путь в снимке. Если вложенный снимок повреждён, `instances.restoreFailed` сообщает об ошибке, а сохранённое дерево остаётся без изменений.

Если при активации обнаружена ошибка в корне снимка, `instances.restoreFailed` передаёт `id: ''` и `path: []`. Если не удалось восстановить отдельный экземпляр, событие указывает путь к ошибке. Повторить попытку можно через `instances.activate()` или команду с id этого экземпляра.

В разрабатываемой версии доступны `instance.create(payload)`, `instance.reset()` и `instance.delete()`. Они читают выбранный id в момент вызова. Если он равен `null`, вызов пропускается.

У `addFx` свой счётчик в каждом scope и у каждого родителя. Функция `createId(index)` получает номера начиная с 1. Занятые id пропускаются. Если генератор повторит id в пределах одного вызова, эффект завершится с `KeyTakenError`. Если следующий номер превысит `Number.MAX_SAFE_INTEGER`, `addFx` отклонит всю пачку с ошибкой `RangeError`. Счётчик сохраняется в снимке. После успешной инициализации всей пачки `instances.created` передаёт начальное состояние каждого нового экземпляра.

### Объектная модель и выборки {#object-model}

В разрабатываемой версии `model(initial, reducers?, options?)` создаёт объектную модель. Если нужны только настройки, передайте пустой объект вторым аргументом. Расширение `.api(reducers)` добавляет команды новому интерфейсу. Оба интерфейса работают с одними данными внутри scope.

```ts
import { model, child, normalize, ref, union, computed, spawn, type Context, type UnionRef } from '@effector-tools/models'

const Tasks = model(
  { title: '', done: false },
  { toggled: task => ({ ...task, done: !task.done }) },
)
const Editable = Tasks.api({
  renamed: (task, title: string) => ({ ...task, title }),
})
const completed = Tasks.instances
  .filter(task => task.done)
  .sortBy((a, b) => a.title.localeCompare(b.title))
```

У выборки есть четыре стора. `$ids` задаёт порядок, `$items` содержит значения в этом порядке, `$state` хранит словарь по id, а `$count` показывает размер. Методы `filter` и `sortBy` можно комбинировать. При равном результате сравнения порядок сохраняется. Чтобы учитывать другие сторы, передайте стор или объект сторов первым аргументом, например `.filter($query, (task, query) => task.title.includes(query))`.

Команды `completed.update({ done: false })` и `completed.delete()` заново определяют состав выборки при записи. Вместо объекта в `update` можно передать функцию от текущего состояния строки. Пример с подзадачами есть в [Todo](./examples#список-задач).

Редьюсер получает текущее состояние и аргумент команды. Он возвращает полное состояние или `null` для удаления. В объектной модели зарезервированы `api`, `instance`, `instances`, `then`, `toJSON` и `@@unitShape`. Имя `outputs` зарезервировано только в функциональной модели. Имена команд должны отличаться от имён полей и унаследованных команд. Только для участников объединения зарезервировано `kind`.

| Операция объектной модели в `instances` | Результат |
| --- | --- |
| `create({ id, payload? })` | Дополняет начальное состояние переданными полями для нового id. Пропускает существующие id. |
| `update({ id, payload })` | Меняет существующие экземпляры по одному id или массиву id. Принимает часть полей или функцию, возвращающую новое состояние. |
| `upsert({ id, payload? })` | Создаёт или дополняет. Как и `create`, принимает также массив записей. |
| `set(entries)` | Собирает значения из начального состояния и каждого payload в порядке входного списка. Удаляет пропущенные id и сохраняет ссылки на неизменившиеся значения. |
| `move({ id, to })` | Перемещает на позицию с нуля. Вместо `to` можно задать `before` или `after` с другим id. |
| `rename({ from, to })` | Меняет id и связанные ссылки. Пропускает отсутствующий исходный или занятый целевой id. Об успешной смене сообщает `renamed`. |
| `reset(idOrIds)`, `resetAll()`, `clear()` | Сброс выбранных или всех строк к начальным значениям. `clear` удаляет все строки. |
| `seed(values)` | Возвращает пару для `fork({ values: [pair] })`. Порядок задают ключи объекта. У приватной объектной модели внутри функционального экземпляра уже есть свой scope, поэтому `seed` выбрасывает ошибку. Используйте `restore` в scope владельца. |
| `$snapshot`, `restore(snapshot)` | Чтение и тихое восстановление `{ ids, instances, lastId }`. Счётчик сохраняет большее значение. Связанные модели восстанавливайте вместе. |

В старых снимках можно опустить `lastId`. Если счётчик задан, он должен быть целым числом от 0 до `Number.MAX_SAFE_INTEGER`. Строковые id должны быть уникальны и точно соответствовать ключам `instances`. Каждая запись должна быть объектом. При ошибке `restore` сохраняет прежние данные. Если передать некорректный сериализованный снимок в `fork`, первое чтение стора в этом scope выбросит исключение.

Привязка даёт команды модели и `instance` с `$id`, `$state`, `created`, `deleted`, `create`, `update`, `upsert`, `rename`, `reset` и `delete`. Она следует за переданным id. После переименования обновите выбор. На каждый новый экземпляр приходится одно событие `created({ id, payload, state })`, на каждое удаление — `deleted({ id, state })`.

## spawn {#spawn}

`spawn(Model.runFx, options?)` возвращает `Effect<P, D, unknown>`. Каждый вызов создаёт временный экземпляр, запускает локальный эффект с исходными параметрами и освобождает экземпляр перед возвратом результата или ошибки.

```ts
import { createEffect, createStore } from 'effector'

const Exports = model(({ created }: Context<string>) => {
  const title = createStore('').on(created, (_, text) => text)
  const runFx = createEffect((report: { title: string; text: string }) =>
    new Blob([report.text]),
  )
  return { title, runFx }
})

const exportFx = spawn(Exports.runFx, {
  key: report => report.title,
  payload: report => report.title,
})
```

`key: (params: P) => string` задаёт id экземпляра. По умолчанию каждый вызов получает новый id. `payload: (params: P) => C` задаёт значение для `created`. Укажите его, если для создания нужен `C`, а `P` ему не соответствует. См. [пример экспорта и отмену](./models#setup-effect).

### KeyTakenError {#keytakenerror}

[`spawn`](#spawn) отклоняет вызов с `KeyTakenError`, если запрошенный ключ занят активным или сохранённым экземпляром. Состояние существующего экземпляра сохраняется. См. [выбор ключа](./models#setup-effect-key).

## child {#child}

У поля в одном скоупе может быть только одно совместимое правило связи. Ссылки могут вести на ещё не загруженные id. Состав объединения фиксируется при объявлении.

`child({ parent, children, field })` принимает две объектные модели. Поле потомка хранит id родителя или null. Удаление каскадное, переименование обновляет связи. В `$idsByParent` id потомков сгруппированы в порядке модели. Для дерева укажите одну модель с обеих сторон.

```ts
const Steps = model({ taskId: '', title: '' })
const steps = child({ parent: Tasks, children: Steps, field: 'taskId' })
const $stepIds = steps.$idsByParent
```

## normalize {#normalize}

Если нормализатор построен на расширении, созданном внутри экземпляра, он работает только при жизни этого экземпляра и в его scope. В другом scope подписчик увидит попытку вызова команды, но преобразование документа и запись не выполнятся.

Используйте `set` для полного документа и `upsert` для частичного обновления. `reconcile` обновляет переданных родителей и заменяет только явно указанные вложенные списки. Пустой список удаляет детей, пропущенный сохраняется. Перенос сохраняет экземпляр. Несовместимый родитель вызывает ошибку при объявлении. Два родителя одного ребёнка в документе вызывают `failed` с `{ operation, input, error }` до первой записи. Подписчики с `batch: false` могут увидеть промежуточные записи.

`normalize(Root, { nested: { steps } })` принимает связь напрямую для входных данных со строковыми id. Для другого формата задайте `id(item, { parentId, index })`, при необходимости `data(item, context)` и вложенные правила с `relation`. Вариант `{ relation, recursive: true }` повторяет правила родителя на каждом уровне. У корня parentId равен null. Для загрузки есть `set(array)` и `upsert(itemOrArray)`. [Пример](./collections#child).

```ts
type Plan = { title: string; steps: { title: string }[] }
const plan = normalize(Tasks, {
  id: (task: Plan) => task.title,
  nested: {
    steps: {
      relation: steps,
      id: (step, { parentId }) => parentId + '/' + step.title,
    },
  },
})
plan.set([{ title: 'Tea', steps: [{ title: 'Boil water' }] }])
```

## ref {#ref}

`ref({ from, to, field })` отслеживает одиночную ссылку с возможным null или список. При удалении цели ссылка обнуляется или исчезает из списка. Переименование обновляет ссылки. Удаление владельца сохраняет цель. В `$idsByTarget` каждому id цели соответствует список id владельцев. Для объединения первый ключ — вид модели.

```ts
const Boards = model({ selected: null as string | null })
const selected = ref({ from: Boards, to: Tasks, field: 'selected' })
const $owners = selected.$idsByTarget
```

## union {#union}

`union({ adult: Adults, child: Children })` объединяет объектные модели. Адрес экземпляра — `{ kind, id }`. Команды доступны через `models`, состояния по виду и id — через `instances.$state`. Метод `instances.delete` принимает одну ссылку или массив.

```ts
const Adults = model({ passport: '' })
const Children = model({ birthCertificate: '' })
const Passengers = union({ adult: Adults, child: Children })
type PassengerRef = UnionRef<typeof Passengers.models>
```

## computed {#computed}

`computed(Tasks, (task, id, get) => result)` возвращает стор результатов по id. Если вторым аргументом передан стор или объект сторов, используйте `(task, source, id, get)`. Вызов `get(otherId)` читает результат того же вычисления для другого id. Цикл вызывает ошибку. Поверхностно равные результаты сохраняют ссылки. Если модель или источник принадлежат экземпляру, читайте вычисляемый стор только в его scope и только при жизни этого экземпляра. Удаление экземпляра очищает стор. Для простых преобразований подходят `.map` стора и `combine`.

```ts
const $counts = computed(Tasks, { steps: $stepIds, owners: $owners },
  (_, source, id) => ({
    steps: source.steps[id]?.length ?? 0,
    owners: source.owners[id]?.length ?? 0,
  }),
)
```

## React

### useModel {#usemodel}

Для SSR используйте провайдер и `useModel(Model, id, { forceScope: true })`. Сохранённая команда относится к исходному экземпляру даже при смене выбора, размонтировании и переименовании. После удаления или успешного восстановления она перестаёт действовать, даже если тот же id сразу заняли снова.

Для объектной модели React-хук `useModel(Editable, id)` возвращает поля состояния, команды выбранного интерфейса и `instance` с полем `id` и методами `reset`, `delete`, `update` и `rename`. Если строки нет, хук вернёт `null`.

Для [объединения](#union) передайте ссылку `{ kind, id }`. Если пассажир есть, проверка `view.kind` сужает тип полей и команд. Если ссылки или пассажира нет, хук вернёт `null`.

```ts
import { useModel } from '@effector-tools/models/react'

function useDocumentNumber(passenger: PassengerRef | null) {
  const view = useModel(Passengers, passenger)
  if (!view) return null
  return view.kind === 'adult' ? view.passport : view.birthCertificate
}
```

```text
function useModel<C, A>(model: Model<C, A>, id: string | null | undefined): ModelView<A> | null
```

У функциональной модели доступны значения сторов, привязанные команды с результатом `void` и `instance` с полем `id` и методами `reset()` и `delete()`. Сброс вызывает локальное событие `reset`. Для отсутствующего или неактивного id хук возвращает `null`. Подписывайтесь на производные события через `model.instances.at(id)`. См. [пример компонента](./models#setup-component).

## Solid

Импортируйте `useModel` из `@effector-tools/models/solid`. Передайте id, ссылку на участника объединения или аксессор. Вызов `view()` вернёт текущее значение или null.

## Vue

Импортируйте `useModel` из `@effector-tools/models/vue`. Передайте id, ссылку на участника объединения, ref или геттер. В setup читайте `view.value`.

### Серверный рендеринг и гидратация {#vue-ssr}

Для каждого запроса создайте отдельный скоуп и приложение. Укажите уникальное имя модели, чтобы `serialize` включил её в [снимок](./models#ssr). Вызовите `useModel` в `setup` до первого `await`. С `forceScope: true` компонент без провайдера бросит ошибку, а не прочитает общее состояние.

::: code-group

```ts [model.ts]
import { restore } from 'effector'
import { model, type Context } from '@effector-tools/models'

export const Notes = model(
  ({ created }: Context<string>) => ({ text: restore(created, '') }),
  { name: 'notes' },
)
```

```vue [Note.vue]
<script setup lang="ts">
import { useModel } from '@effector-tools/models/vue'
import { Notes } from './model'

const note = useModel(Notes, 'a', { forceScope: true })
</script>

<template>
  <p>{{ note?.text }}</p>
</template>
```

```ts [app.ts]
import type { Scope } from 'effector'
import { EffectorScopePlugin } from 'effector-vue/composition'
import { createSSRApp } from 'vue'
import Note from './Note.vue'

export function createNoteApp(scope: Scope) {
  return createSSRApp(Note).use(EffectorScopePlugin({ scope }))
}
```

```ts [server.ts]
import { allSettled, fork, serialize } from 'effector'
import { renderToString } from 'vue/server-renderer'
import { createNoteApp } from './app'
import { Notes } from './model'

export async function render(text: string) {
  const scope = fork()
  await allSettled(Notes.instances.create, {
    scope,
    params: { id: 'a', payload: text },
  })
  const html = await renderToString(createNoteApp(scope))
  return { html, values: serialize(scope) }
}
```

```ts [client.ts]
import { allSettled, fork, type serialize } from 'effector'
import { createNoteApp } from './app'
import { Notes } from './model'

export async function hydrate(values: ReturnType<typeof serialize>) {
  const scope = fork({ values })
  await allSettled(Notes.instances.activate, { scope })
  createNoteApp(scope).mount('#app')
}
```

:::

Поместите `html` внутрь `#app` и передайте `values` клиенту через механизм передачи данных вашего фреймворка. В браузере вызовите `hydrate(values)`. До `activate` хук возвращает `null` для сохранённого экземпляра функциональной модели. Если вызвать `mount` раньше, разметка может не совпасть. Объектные модели читают снимок без активации.

## Типы {#types}

Эти типы доступны в корневом модуле.

- `Context`, `Model`, `ModelAt`, `ModelOptions`, `Row`, `AtId`
- `ObjectModel`, `ObjectModelOptions`, `ObjectSnapshot`, `Selection`, `StateOf`, `Instances`, `Ids`, `MoveParams`, `RenameParams`
- `Child`, `ChildConfig`, `Ref`, `RefConfig`, `Referrers`, `Union`, `UnionModels`, `UnionRef`, `UnionInstances`
- `ComputedGet`, `Normalizer`, `NormalizeSpec`, `NormalizeContext`, `NestedSpec`, `NestedContext`

Типы адаптеров — `ModelView`, `ObjectView`, `UnionView`. Solid — `MaybeAccessor`.
