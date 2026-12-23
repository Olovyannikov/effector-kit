# Build a todo list

<Demo app="todo" title="Todo list · @effector-tools/models" :height="560" />

## Describe tasks and steps {#_1-models}

Create the models outside the component. Each task has a title and a completion flag. The child relation owns cleanup.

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



## Add tasks and clear completed ones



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

Use `create({ id, payload })` when you have an id. Otherwise `addFx` generates ids and returns an array, even for one task. Each new task also produces its own `instances.created` event.

## Render by id in React {#react}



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

The list subscribes to ids, each task to its own state and step count. The id key keeps the local input draft with its task when the order changes.

## Check cascading deletion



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
