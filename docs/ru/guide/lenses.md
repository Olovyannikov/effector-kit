# Выборки

Выборка отслеживает id, подходящие под условие. Объявите её один раз и используйте для отображения и массовых изменений.

## Фильтрация и сортировка {#a-predicate-with-a-source}



```ts
import { createEvent, createStore, sample } from 'effector'
import { model } from '@effector-tools/models'

const Tasks = model({ title: '', done: false })
const searched = createEvent<string>()
const $query = createStore('').on(searched, (_, text) => text)
const visible = Tasks.instances
  .filter($query, (task, query) => task.title.includes(query))
  .filter(task => !task.done)
  .sortBy((a, b) => a.title.localeCompare(b.title))

const $titles = visible.$items.map(items => items.map(task => task.title))
const $firstId = visible.$ids.map(ids => ids[0] ?? null)
const $count = visible.$count
```

При равных ключах сортировки сохраняется прежний порядок. Сортировка выборки сохраняет порядок исходной модели. В `visible.$state` можно найти выбранные значения по id. Для порядка используйте `$ids`, особенно когда id — строки с числами.

## Запись в текущую выборку



```ts
const completeVisible = createEvent()
sample({
  clock: completeVisible,
  fn: () => ({ done: true }),
  target: visible.update,
})
const clearDone = Tasks.instances.filter(task => task.done).delete
```

Состав выборки определяется в момент записи. Вторая команда в том же такте видит результат первой. Если новое значение зависит от текущего, используйте `update(task => ({ ...task, done: !task.done }))`. Вызов `clearDone()` удаляет только выполненные задачи. Привязка по `$firstId` следует за выборкой и после правки может указывать на другую задачу.

## Тест выборки



```ts
import { allSettled, fork } from 'effector'
import { expect, test } from 'vitest'

test('complete only matching tasks', async () => {
  const scope = fork({ values: [Tasks.instances.seed({
    a: { title: 'Tea', done: false },
    b: { title: 'Milk', done: false },
  })] })
  await allSettled(searched, { scope, params: 'Tea' })
  await allSettled(completeVisible, { scope })
  await allSettled(clearDone, { scope })
  expect(scope.getState(Tasks.instances.$ids)).toEqual(['b'])
})
```
