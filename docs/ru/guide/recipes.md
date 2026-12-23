# Рецепты

## Загрузка и обновление списка

Преобразуйте ответ в записи для `instances.set`. Команда удаляет пропущенные id, сохраняет ссылки на неизменившиеся значения и повторяет порядок ответа. Для очередной страницы бесконечного списка используйте `upsert`, чтобы сохранить предыдущие страницы.

```ts
import { createEffect, createEvent, createStore, sample } from 'effector'
import { model } from '@effector-tools/models'

type TodoDto = { id: string; title: string; completed: boolean }
const Todos = model({ title: '', completed: false }, {}, { name: 'todos' })
const toItems = (list: TodoDto[]) =>
  list.map(({ id, ...payload }) => ({ id, payload }))
const fetchTodosFx = createEffect(async (): Promise<TodoDto[]> => {
  const response = await fetch('/api/todos')
  if (!response.ok) throw Error(response.statusText)
  return response.json()
})
sample({ clock: fetchTodosFx.doneData, fn: toItems, target: Todos.instances.set })
```

## Farfetched и effector-refetch

Вместо `fetchTodosFx.doneData` выберите одно из событий ниже. Редактируемые данные храните в модели. В effector-refetch запрос можно также перезапустить после мутации.

```ts
import { createQuery as farfetched } from '@farfetched/core'
import { createQuery as refetch } from 'effector-refetch'

const remote = farfetched({ effect: fetchTodosFx })
sample({
  clock: remote.finished.success,
  fn: ({ result }) => toItems(result),
  target: Todos.instances.set,
})

const cached = refetch({ effect: fetchTodosFx, cache: true })
sample({
  clock: cached.finished.done,
  fn: ({ result }) => toItems(result),
  target: Todos.instances.set,
})
```

## Реакция на создание

После публикации группы `created` срабатывает на каждый новый id. Повторная загрузка тех же данных не запускает этот эффект.

```ts
const detailsFx = createEffect((id: string) =>
  fetch('/api/todos/' + encodeURIComponent(id)),
)
sample({ clock: Todos.instances.created, fn: ({ id }) => id, target: detailsFx })
```

## Создать до ответа сервера {#создать-до-ответа-сервера}

Создайте экземпляр с локальным id и переименуйте его после сохранения. Так сохранятся изменения, сделанные во время запроса. Индексы связей обновятся автоматически. Меняйте выбор, только если пользователь всё ещё работает с этим черновиком.

```ts
const selected = createEvent<string>()
const $selection = createStore<string | null>(null)
  .on(selected, (_, id) => id)
  .on(Todos.instances.renamed, (id, { from, to }) => id === from ? to : id)

const saved = createEvent<{ draftId: string; id: string }>()
sample({
  clock: saved,
  fn: ({ draftId, id }) => ({ from: draftId, to: id }),
  target: Todos.instances.rename,
})
```

Если целевой id занят, переименование пропускается. Решите в приложении, как объединять конфликтующие черновики. Для процесса с текущими запросами сохраняйте локальный id, а серверный храните отдельно, как в [Заметках](./examples#заметки-оптимистичное-создание).

## Хранение и отмена {#сохранить-модель-между-сессиями}

Сохраняйте `instances.$snapshot` и передавайте снимки в `instances.restore`. Полное восстановление уместно, если можно отбросить все последующие правки. Для отката одного запроса запомните прежние значения полей и id запроса. Возвращайте значение только при отсутствии более свежих правок. См. [транзакции](./transactions).

```ts
const checkpoint = createEvent()
const undo = createEvent()
const captured = sample({ clock: checkpoint, source: Todos.instances.$snapshot })
const $saved = createStore<import('@effector-tools/models').ObjectSnapshot<{
  title: string; completed: boolean
}> | null>(null, { serialize: 'ignore' }).on(captured, (_, state) => state)
sample({
  clock: undo,
  source: $saved,
  filter: (snapshot): snapshot is NonNullable<typeof snapshot> => snapshot !== null,
  target: Todos.instances.restore,
})
```

## Перетаскивание

```ts
const dropped = createEvent<{ id: string; overId: string }>()
sample({
  clock: dropped,
  fn: ({ id, overId }) => ({ id, before: overId }),
  target: Todos.instances.move,
})
```

Перемещение меняет порядок модели. Для сортировки представления используйте [выборку](./lenses), для загрузки вложенных данных — [normalize](./api#normalize).
