# Migrating from `@effector-kit/models`

Start with one instance and its lifecycle. If the original factory created local events, stores and effects, move that description into a [functional model](./models). If it only updated fields, move the initial values and pure reducers into an [object model](./collections).

```ts
import { createEvent, createStore } from 'effector'
import { model, type Context } from '@effector-tools/models'

const Editors = model(({ created, reset }: Context<string>) => {
  const edited = createEvent<string>()
  const $title = createStore('')
    .on(created, (_, text) => text)
    .on(edited, (_, text) => text)
    .reset(reset)
  return { title: $title, edited }
})
const Titles = model(
  { title: '' },
  { edited: (_, title: string) => ({ title }) },
)
const editor = Editors.instances.at('a')
const item = Titles.instances.at('a')
editor.instance.create('Tea')
item.instance.create({ title: 'Tea' })
editor.edited('Milk')
item.edited('Milk')
```

Use `Context.created` to initialize a process and return the commands that callers can invoke. Read a selected instance through `instances.at($selected)`. For bulk actions on plain data use [selections](./lenses). Model owned records with [child](./api#child), links with [ref](./api#ref) and heterogeneous targets with [union](./api#union). In React, Solid and Vue bind by id using [useModel](./api#usemodel). Test the migration with two scopes before moving stored data. For earlier versions of this fork see [upgrading Models](./migration-0-13).
