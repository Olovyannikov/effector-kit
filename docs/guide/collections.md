# Object models

Use an object model for plain data such as tasks, dishes or passengers. One Effector store holds all instances in a scope. Choose a [functional model](./models) when each instance needs its own units, effects or cleanup. This guide targets the next breaking release. [Migrating from 0.13](./migration-0-13#object-migration).

## Define the data and commands {#collection}

The first argument gives the initial state. Add pure reducers in the second argument. Return a complete value, the original reference to skip a change, or `null` to remove the instance. Put options third. For a named model without commands use `model(initial, {}, { name })`.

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

Both interfaces share the four collection stores (`$state`, `$ids`, `$items`, `$count`) and lifecycle events. Only `Editable` exposes `titled`. Define it in another module when editing needs separate dependencies. Keep both commands in the original call for a small model.

When an instance creates an extension, its `at` bindings and `filter` and `sortBy` selections require the owner's scope. In another scope the binding returns `null` for the address and state, and the selection is empty. Deleting the owner clears these projections. Inherited commands keep the lifetime of the model that declared them, including when called through `useModel`.

## Address one instance {#at}

```ts
const task = Editable.instances.at('tea')
Todos.instances.create({ id: 'tea', payload: { title: 'Tea' } })
task.toggled()
task.titled('Green tea')
const $task = task.instance.$state
const $completed = Todos.instances.filter(todo => todo.done).$ids
```

Declare the binding once. For a changing selection pass a `Store<string | null>` to `at`. A null id skips bound commands. With a known id you can call `task.instance.create()` even when the state is still null. [Selections](./lenses) target multiple instances.

## Command order in one tick {#command-order}

Within a scope, object models process commands in the order they reach the model. Each delivery runs once and sees the previous write. For example, sending the same toggle twice flips the value twice. A direct target can reach the model before a target routed through `.prepend` or another `sample`, even if it comes last in the array.

The model emits `created`, `deleted` and `renamed` in write order. If you create `a` and `b` in one batch and then delete `b` in the same tick, subscribers receive `created(a)`, `created(b)`, then `deleted(b)`. When `set` replaces the selected instance, the binding reports `instance.deleted` for the old id before `instance.created` for the new id.

If an action needs the new id after a rename, use `instances.renamed` as its clock and take `to` from the event. For example, a command that runs alongside `rename` can still read the old selected id if the selection updates on `renamed`.

The default `instances.addFx` handler queues the write when it runs, during the current tick. If you trigger `addFx` and then `clear` in the same tick, `clear` can run before the handler and leave the new instances in the collection. To run a command after the write succeeds, use `addFx.doneData` as its clock or await the returned promise, even if you don't need the ids.

The effect completes in a microtask. `addFx.doneData` carries the ids allocated by that call. `addFx.pending` stays true until all calls finish.

If `at($id)` selects the first instance, two successive delete commands can remove two instances. A single batch deletion reports at most one instance on that binding, even when it also deletes children through a cascade. `restore` emits no lifecycle events, and the next command uses the restored state.

An independent `sample` or effect triggered by the same clock can see the state from before the command. If the next action depends on a successful creation or deletion, use `instances.created` or `instances.deleted` as its clock and read the id and state from the event payload. Creating an existing id emits no `created` event. For updates that can leave the state unchanged, keep dependent changes in one reducer.

Here only new tasks with an empty title get a default title.

```ts
import { sample } from 'effector'

sample({
  clock: Todos.instances.created,
  filter: ({ state }) => state.title === '',
  fn: ({ id }) => ({ id, payload: 'Untitled' }),
  target: Editable.titled,
})
```

## Ownership and nested data {#child}

```ts
const Steps = model({ taskId: '', title: '', done: false })
const steps = child({ parent: Todos, children: Steps, field: 'taskId' })
const plan = normalize(Todos, { nested: { steps } })
plan.set([{ id: 'tea', title: 'Tea', steps: [{ id: 'boil', title: 'Boil water' }] }])

const $stepCounts = computed(Todos, steps.$idsByParent, (_, ids, id) =>
  ids[id]?.length ?? 0,
)
```

Deleting a task deletes its steps. Renaming it updates `taskId`. Each child id must be unique across the child model. For ids unique within a parent, provide a nested `id` function using `parentId` as in [Food](./examples#food-order). Use `plan.upsert` for partial responses. `plan.set` reconciles all participating models and removes omitted instances.

## References across models {#ref}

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

Removing the list leaves the task alive. Removing the task cleans up its references. The `kind` distinguishes tasks and steps with equal ids. For a single target model use a nullable string id for a single reference or a string array for many.

## React, Solid and Vue {#react}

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

Render by id with [React useList](./todo-tutorial#react), Solid `<For>` or Vue `v-for`. Import `useModel` from the framework entry. Solid returns an accessor and Vue a computed ref. Read the current view inside the handler when the id can change.
