# Target API examples

[Decision](../0002-one-model-interface.md) · [API audit](./audit.md) · [Implementation plan](./plan.md)

These are design examples for the next breaking release. Models 0.13 does not implement the object overload or the new lifecycle methods. The examples share declarations within this page. In an application, declare models and bindings at module scope and start work from events. The direct calls below illustrate a sequence of actions.

## Start with one module

```ts
import { createEvent, createStore, sample } from 'effector'
import { model, child, normalize, ref, union, type Context } from '@effector-tools/models'

const Todos = model(
  { title: '', completed: false },
  {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    renamed: (todo, title: string) => ({ ...todo, title }),
  },
)

Todos.instances.create({ id: 'a', payload: { title: 'Milk' } })
const todo = Todos.instances.at('a')
todo.toggled()
todo.renamed('Coffee')
todo.instance.reset() // { title: '', completed: false }
```

An object alone is enough for plain data. With options, pass reducers second, even when the object has no commands. This keeps command names unambiguous. A name is optional for in-memory use.

```ts
const Tags = model({ label: '' })
const Restaurants = model({ title: '' }, {}, { name: 'restaurants' })
```

## Split behavior across modules when needed

```ts
// products.ts
const Products = model(
  { title: '', price: 0, stock: 0 },
  { renamed: (product, title: string) => ({ ...product, title }) },
)

// inventory.ts
const Inventory = Products.api({
  reserved: product =>
    product.stock > 0 ? { ...product, stock: product.stock - 1 } : product,
})

// pricing.ts
const Pricing = Products.api({
  priceChanged: (product, price: number) => ({ ...product, price }),
})

Products.instances.create({ id: 'tea', payload: { stock: 2 } })
Inventory.instances.at('tea').reserved()
Pricing.priceChanged({ id: 'tea', payload: 4 })
```

All three interfaces see `{ title: '', price: 4, stock: 1 }` for `tea` in the same scope. All inherit `renamed`. Only Inventory exposes `reserved` and only Pricing exposes `priceChanged`. An extension of Inventory inherits both of its commands. The base model keeps its original interface.

## Give each process its own units

```ts
const Editors = model(({ created, reset }: Context<string>) => {
  const edited = createEvent<string>()
  const $title = createStore('')
    .on(created, (_, title) => title)
    .on(edited, (_, title) => title)
    .reset(reset)

  return { title: $title, edited }
})

const $selected = createStore<string | null>('a')
const editor = Editors.instances.at($selected)
const resetClicked = createEvent()

sample({ clock: resetClicked, target: editor.instance.reset })

editor.instance.create('Draft')
editor.edited('Ready')
```

Here the description chooses which stores reset. It can own effects and nested models. Use `spawn` for a temporary process. Functional models have no `.api` extension method.

## Generate ids or supply them

```ts
const submitted = createEvent<string>()
const submittedIds = createEvent<string[]>()

sample({
  clock: submitted,
  fn: title => ({ payload: { title } }),
  target: Todos.instances.addFx,
})
sample({ clock: Todos.instances.addFx.doneData, target: submittedIds })

Todos.instances.update({ id: 'a', payload: { completed: true } })
Todos.instances.upsert({ id: 'b', payload: { title: 'Bread' } })
```

The example has one producer for `addFx`. When several producers need their own results, use an attached effect for each producer. One call with `[{ payload: 'A' }, { payload: 'B' }]` creates two editors. A model with `Context<string[]>` receives one array through `{ payload: ['A', 'B'] }`.

## Read a selection and write to it

```ts
const active = Todos.instances
  .filter(todo => !todo.completed)
  .sortBy((a, b) => a.title.localeCompare(b.title))

const $titles = active.$items.map(items => items.map(todo => todo.title))
const completeVisible = createEvent()

sample({
  clock: completeVisible,
  fn: () => ({ completed: true }),
  target: active.update,
})
```

The write targets the selection at delivery time. A reactive predicate can also use `.filter($filter, (todo, filter) => ...)`. The store `$items` supplies ordered values and `$ids` supplies keys.

## Load related data

```ts
const Dishes = model({ restaurantId: '', title: '', price: 0 })
const dishes = child({
  parent: Restaurants,
  children: Dishes,
  field: 'restaurantId',
})

const menu = normalize(Restaurants, { nested: { dishes } })
menu.set([
  { id: 'cafe', title: 'Cafe', dishes: [{ id: 'cafe/tea', title: 'Tea', price: 4 }] },
])
```

Here each input already has a unique string id. Food uses dish names that are unique only within a restaurant. Keep the explicit nested id function in that case. Use `menu.upsert` when loading only part of the menu.

```ts
const Adults = model({ passport: '' })
const Children = model({ birthCertificate: '' })
const Passengers = union({ adult: Adults, child: Children })

type PassengerRef =
  | { kind: 'adult'; id: string }
  | { kind: 'child'; id: string }
const Bookings = model({ passengers: [] as PassengerRef[] })
ref({ from: Bookings, to: Passengers, field: 'passengers' })
```

Removing a referenced passenger cleans up the booking. Removing a booking leaves its passengers alive. Deleting a restaurant cascades to its dishes.

## Render through the platform

```tsx
import { useList } from 'effector-react'
import { useModel } from '@effector-tools/models/react'

function TodoList() {
  const items = useList(active.$ids, {
    getKey: id => id,
    fn: id => <TodoItem id={id} />,
  })
  return <ul>{items}</ul>
}

function TodoItem({ id }: { id: string }) {
  const todo = useModel(Todos, id)
  if (!todo) return null

  return (
    <li>
      <button onClick={() => todo.toggled()}>{todo.title}</button>
      <button onClick={() => todo.instance.delete()}>Remove</button>
    </li>
  )
}

function DocumentNumber({ passenger }: { passenger: PassengerRef }) {
  const view = useModel(Passengers, passenger)
  if (!view) return null
  return <span>{view.kind === 'adult' ? view.passport : view.birthCertificate}</span>
}
```

Use the same id store with Solid's `<For>` and Vue's `v-for` keyed by id. Keep the Solid accessor and Vue computed ref. An absent instance has no bound UI commands. Create it from the parent through the model.
