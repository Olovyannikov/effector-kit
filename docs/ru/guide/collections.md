# Объектные модели

Объектная модель подходит для однотипных данных, например задач, блюд или пассажиров. Один стор Effector хранит все экземпляры в пределах scope. Если каждому экземпляру нужны свои юниты, эффекты или очистка, используйте [функциональную модель](./models). Руководство описывает версию с несовместимыми изменениями. [Переход с 0.13](./migration-0-13#object-migration).

## Данные и команды {#collection}

Первый аргумент задаёт начальное состояние, второй — чистые редьюсеры. Верните полное значение, исходную ссылку для пропуска записи или `null` для удаления экземпляра. Опции передаются третьим аргументом. Для модели с именем без команд используйте `model(initial, {}, { name })`.

```ts
import { model, child, ref, union, computed, normalize } from '@effector-tools/models'

const Todos = model(
  { title: '', done: false },
  { toggled: todo => ({ ...todo, done: !todo.done }) },
  { name: 'todos' },
)
const Editable = Todos.api({
  titled: (todo, title: string) => ({ ...todo, title }),
})
```

У обоих интерфейсов общие сторы коллекции (`$state`, `$ids`, `$items`, `$count`) и события жизненного цикла. Команда `titled` доступна только через `Editable`. Её можно объявить в другом модуле, если для редактирования нужны отдельные зависимости. В небольшой модели обе команды удобно описать в исходном вызове.

Если расширение создано внутри экземпляра, его привязки `at` и выборки `filter` и `sortBy` работают только в скоупе владельца. В другом скоупе адрес и состояние привязки равны `null`, а выборка пуста. Удаление владельца очищает эти проекции. Срок жизни унаследованной команды определяет модель, в которой команда объявлена. Это правило действует и при вызове через `useModel`.

## Обращение к экземпляру {#at}

```ts
const task = Editable.instances.at('tea')
Todos.instances.create({ id: 'tea', payload: { title: 'Tea' } })
task.toggled()
task.titled('Green tea')
const $task = task.instance.$state
const $completed = Todos.instances.filter(todo => todo.done).$ids
```

Создайте привязку один раз. Для меняющегося выбора передайте в `at` стор `Store<string | null>`. При пустом id команды пропускаются. Если id известен, можно вызвать `task.instance.create()`, даже пока состояние равно `null`. Для групповых операций есть [выборки](./lenses).

## Порядок команд в одном такте {#command-order}

Внутри одного скоупа объектные модели обрабатывают команды в порядке поступления. Каждая команда выполняется один раз и видит результат предыдущей записи. Например, два вызова `toggled` вернут флаг в исходное состояние. Прямая команда может дойти до модели раньше команды, которая проходит через `.prepend` или ещё один `sample`, даже если в массиве `target` она стоит последней.

События `created`, `deleted` и `renamed` приходят в порядке записи. Если одним пакетом создать `a` и `b`, а затем в том же такте удалить `b`, подписчики получат `created(a)`, `created(b)` и `deleted(b)`. Когда `set` заменяет выбранный экземпляр, привязка сначала сообщает об удалении старого через `instance.deleted`, затем о создании нового через `instance.created`.

Если действию нужен новый id после переименования, используйте `instances.renamed` как `clock` и берите `to` из события. Например, если выбор обновляется по `renamed`, команда, запущенная параллельно с `rename`, ещё может прочитать старый id.

Стандартный обработчик `instances.addFx` ставит запись в очередь, когда начинает выполняться в текущем такте. Если в одном такте вызвать `addFx`, а затем `clear`, очистка может пройти до запуска обработчика. Тогда новые экземпляры останутся в коллекции. Чтобы выполнить команду после успешной записи, используйте `addFx.doneData` как `clock` или дождитесь результата через `await`, даже если сами id вам не нужны.

Эффект завершается в микрозадаче. Событие `addFx.doneData` передаёт id, выданные конкретному вызову. Стор `addFx.pending` остаётся равным `true`, пока не завершатся все вызовы.

Если `at($id)` выбирает первый экземпляр, две последовательные команды удаления могут удалить два экземпляра. При пакетном удалении `instance.deleted` этой привязки сработает максимум один раз, даже если та же команда каскадно удаляет дочерние экземпляры. Команда `restore` не вызывает событий жизненного цикла. Следующая команда увидит восстановленное состояние.

Независимый `sample` или эффект с тем же `clock` может увидеть состояние до выполнения команды. Если следующее действие зависит от успешного создания или удаления экземпляра, используйте `instances.created` или `instances.deleted` как `clock`. Берите id и состояние из события. Попытка создать экземпляр с существующим id не вызовет `created`. Если обновление может оставить состояние без изменений, объедините зависимые изменения в одном редьюсере.

В этом примере заголовок по умолчанию получат только новые задачи с пустым названием.

```ts
import { sample } from 'effector'

sample({
  clock: Todos.instances.created,
  filter: ({ state }) => state.title === '',
  fn: ({ id }) => ({ id, payload: 'Без названия' }),
  target: Editable.titled,
})
```

## Владение и вложенные данные {#child}

```ts
const Steps = model({ taskId: '', title: '', done: false })
const steps = child({ parent: Todos, children: Steps, field: 'taskId' })
const plan = normalize(Todos, { nested: { steps } })
plan.set([{ id: 'tea', title: 'Tea', steps: [{ id: 'boil', title: 'Boil water' }] }])

const $stepCounts = computed(Todos, steps.$idsByParent, (_, ids, id) =>
  ids[id]?.length ?? 0,
)
```

При удалении задачи удаляются её шаги, а при переименовании меняется `taskId`. Id шага должен быть уникален во всей модели шагов. Если он уникален лишь внутри родителя, задайте вложенную функцию `id` с учётом `parentId`, как в [Food](./examples#заказ-еды). Для частичных ответов используйте `plan.upsert`. Вызов `plan.set` сверяет все участвующие модели и удаляет пропущенные экземпляры.

## Ссылки между моделями {#ref}

```ts
import type { UnionRef } from '@effector-tools/models'

const Search = union({ task: Todos, step: Steps })
type Hit = UnionRef<typeof Search.models>
const Lists = model({ favorites: [] as Hit[] })
const favorites = ref({ from: Lists, to: Search, field: 'favorites' })
const $byTask = favorites.$idsByTarget.map(index => index.task)
Lists.instances.create({
  id: 'me', payload: { favorites: [{ kind: 'task', id: 'tea' }] },
})
```

Удаление списка сохраняет задачу. Удаление задачи очищает ссылки на неё. Поле `kind` различает задачу и шаг с одинаковым id. Для ссылок на одну модель используйте `string | null` или массив строк.

## React, Solid и Vue {#react}

```tsx
import { useModel } from '@effector-tools/models/react'

function SearchHit({ hit }: { hit: Hit }) {
  const view = useModel(Search, hit)
  if (!view) return null
  return view.kind === 'task'
    ? <button onClick={() => view.toggled()}>{view.title}</button>
    : <span>{view.title}</span>
}
```

Рендерите список по id через [React useList](./todo-tutorial#react), Solid `<For>` или Vue `v-for`. Импортируйте `useModel` из адаптера нужного фреймворка. Solid возвращает аксессор, Vue — вычисляемый ref. Если id меняется, читайте актуальное представление внутри обработчика.
