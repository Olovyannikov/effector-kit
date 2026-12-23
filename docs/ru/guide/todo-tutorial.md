# Список задач

<Demo app="todo" title="Список задач · @effector-tools/models" :height="560" open-label="Открыть" source-label="Исходники" />

## Опишите задачи и шаги {#_1-models}

Создайте модели вне компонента. У каждой задачи есть название и отметка о выполнении. Связь с шагами отвечает за их удаление.

```ts
import { createEvent, sample } from 'effector'
import { model, child } from '@effector-tools/models'

const Todos = model(
  { title: '', done: false },
  { toggled: todo => ({ ...todo, done: !todo.done }) },
)
const Steps = model({ todoId: '', title: '' })
const steps = child({ parent: Todos, children: Steps, field: 'todoId' })
```



## Добавьте задачи и удалите выполненные



```ts
const entered = createEvent<string>()
sample({
  clock: entered,
  filter: title => title.trim().length > 0,
  fn: title => ({ payload: { title: title.trim() } }),
  target: Todos.instances.addFx,
})
const completed = Todos.instances.filter(task => task.done)
const $remaining = Todos.instances.filter(task => !task.done).$count
```

Если id уже есть, используйте `create({ id, payload })`. В остальных случаях `addFx` сгенерирует id и вернёт массив даже для одной задачи. Для каждой новой задачи также сработает `instances.created`.

## Отобразите задачи в React по id {#react}



```tsx
import { useList, useUnit, useStoreMap } from 'effector-react'
import { useModel } from '@effector-tools/models/react'

function Task({ id }: { id: string }) {
  const task = useModel(Todos, id)
  const count = useStoreMap({
    store: steps.$idsByParent, keys: [id],
    fn: (index, [key]) => index[key!]?.length ?? 0,
  })
  if (!task) return null
  return <li><button onClick={() => task.toggled()}>
    {task.done ? '✓ ' : ''}{task.title} ({count})
  </button></li>
}

function List() {
  const [add, clear, remaining] = useUnit([entered, completed.delete, $remaining])
  const tasks = useList(Todos.instances.$ids, {
    getKey: id => id,
    fn: id => <Task id={id} />,
  })
  return <>
    <form onSubmit={event => {
      event.preventDefault()
      add(String(new FormData(event.currentTarget).get('title') ?? ''))
      event.currentTarget.reset()
    }}>
      <input name="title" /><button>Add</button>
    </form>
    <ul>{tasks}</ul>
    <button onClick={() => clear()}>Clear completed</button>
    <span>{remaining}</span>
  </>
}
```

Список подписан на id, каждая задача — на своё состояние и число шагов. Ключ по id сохраняет локальный черновик у нужной задачи при смене порядка.

## Проверьте каскадное удаление



```ts
import { allSettled, fork } from 'effector'
import { expect, test } from 'vitest'

test('clearing a task removes its steps', async () => {
  const scope = fork()
  await allSettled(Todos.instances.create, { scope, params: { id: 'a' } })
  await allSettled(Steps.instances.create, {
    scope, params: { id: 'step', payload: { todoId: 'a' } },
  })
  await allSettled(Todos.toggled, { scope, params: { id: 'a' } })
  await allSettled(completed.delete, { scope })
  expect(scope.getState(Steps.instances.$ids)).toEqual([])
})
```
