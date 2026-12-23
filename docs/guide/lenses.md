# Selections

A selection tracks the ids matching a predicate. Declare it once and reuse it for both display and bulk changes.

## Filter and sort {#a-predicate-with-a-source}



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

Equal sort keys preserve the previous order. A sort on the selection leaves the source order intact. Read `visible.$state` to look up selected values by id. Use `$ids` for order, especially for numeric string ids.

## Write to the current selection



```ts
const completeVisible = createEvent()
sample({
  clock: completeVisible,
  fn: () => ({ done: true }),
  target: visible.update,
})
const clearDone = Tasks.instances.filter(task => task.done).delete
```

The writer checks membership when the command arrives. A second write in the same tick sees the first change. Use `update(task => ({ ...task, done: !task.done }))` for a change that depends on the current value. Calling `clearDone()` removes only completed tasks. A bound id from `$firstId` tracks the selection and can point to another task after an edit.

## Test the selection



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
