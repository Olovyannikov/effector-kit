# Why use models?

You're building a tabbed editor. A user saves document A and immediately switches to B. Which tab should show the saving indicator? Where should an error appear if the user closes A and opens it again before the response arrives?

One document needs a text store and a save effect. Open several documents and the logic stays the same, but each document has its own text and requests. Users can close any tab at any time. **A model lets you describe one editor and create independent instances as users open tabs.**

## When Effector alone is enough {#alternatives}

Start with a shared effect. Pass it the text, document id and abort signal.

```ts
import { createEffect } from 'effector'

type Save = { id: string, text: string, signal: AbortSignal }

const saveDocumentFx = createEffect(
  async ({ id, text, signal }: Save) => {
    const response = await fetch('/documents/' + encodeURIComponent(id), {
      method: 'PUT',
      body: text,
      signal,
    })
    if (!response.ok) throw new Error(response.statusText)
  },
)
```

While A is saving, the shared `saveDocumentFx.pending` is `true`. Bind every tab's button to it and B will show the indicator too. There are several ways to separate their state.

| What you know up front | Where to start | What to account for |
| --- | --- | --- |
| Documents only hold data | A store with a dictionary keyed by id | Once you add requests, track responses, errors and the number of active requests per id |
| There are always two editors, say an original and a translation | Call a factory twice at module scope | With a variable number of tabs, you also need to track the units and release them on close |
| The draft only matters while a component is visible | Local component state in React | Unmounting loses the draft. This matters when switching tabs should only hide a document |

The choice depends on what ends the work. An editor has its own lifetime if it should survive a component unmount and stop when the user closes the tab.

## One editor per tab {#editor}

Each instance of a [functional model](./models#setup) creates its own Effector units. Keep the shared request and use `attach` to give each document a local effect. Its `pending` tracks calls from that editor alone.

```ts
import { attach, createEvent, createStore, sample } from 'effector'
import { model } from '@effector-tools/models'

const Documents = model(({ id, $signal }) => {
  const changed = createEvent<string>()
  const saveClicked = createEvent()
  const $text = createStore('').on(changed, (_, text) => text)

  const saveFx = attach({
    source: $signal,
    mapParams: (text: string, signal) => ({ id, text, signal }),
    effect: saveDocumentFx,
  })
  const $error = createStore<string | null>(null)
    .on(saveFx.failData, (_, error) => error.message)
    .reset(saveFx)

  sample({ clock: saveClicked, source: $text, target: saveFx })
  return { text: $text, saving: saveFx.pending, error: $error, changed, saveClicked }
})
```

Inside the editor, `changed` carries only the text. Outside it, select an [instance by id](./models#setup-at). You can declare the bindings before either tab opens.

```ts
const a = Documents.instances.at('a')
const b = Documents.instances.at('b')

Documents.instances.create([{ id: 'a' }, { id: 'b' }])
a.changed('Plan')
b.changed('Notes')
a.saveClicked()
```

While the request runs, A has `saving: true` and B keeps `saving: false`. An error reaches A through its local `saveFx.failData`. A subscriber to the shared `saveDocumentFx.failData` sees failures from every document.

## How an address outlives an instance {#lifetime}

Continue the example while the server is still processing the request.

```ts
a.instance.delete()
a.instance.create()
a.changed('New draft')
```

The binding `a` follows the id `'a'` to the new editor. A late response from the previous editor must leave the new editor's text, error and saving status alone.

Deletion releases local connections and signals cancellation. Here `fetch` receives the signal through `$signal`. The server may already have written the document. If the order of writes matters on the server, the application needs a separate version check or request queue.

## Why this gets complicated {#complexity}

In a typical Effector application you can declare the graph of events, stores and effects up front. Here part of the graph appears when a tab opens and disappears when it closes. Even a hand-written implementation has to handle several cases.

- **Isolation.** Two server requests can open document A in separate scopes. Each `fork()` isolates the state of one request. Within a scope, you still need to distinguish the tabs. For [nested models](./models#setup-nesting), ownership matters too. Two documents can each have a comment with the same local id.
- **Restoration.** JSON can carry text, but subscriptions and running requests stay on the server. [Activation after SSR](./models#ssr) creates fresh units. Separate `created` and `restored` events let the editor reuse saved text without fetching it again.
- **Write order.** Toggling a favorite flag twice in one tick should restore its original value. Both operations could read the same old value. This is why [object model reducers read state at write time](./design#causality-between-models).

Some complexity comes from API choices. You can wire a command into `sample` before the first instance exists. TypeScript knows its type, but at runtime the library has yet to see which units the function returns. That puts [limits on early access to metadata](./models#setup-nesting). Managing unit lifetimes also relies on Effector graph internals. Check [version compatibility](./models#limits) when upgrading.

## Why there are two forms {#tradeoffs}

In [Food](./examples#food-order), each dish has a name and a price. One shared store and operations by id cover the whole menu. The order for each restaurant has its own lines, total, error and lock during submission. It stays open while the user visits other restaurants.

Both forms of [`model`](./api#model) let you address instances by id. The argument determines what each instance costs.

- **An object** describes the fields of an [object model](./collections). Instances share storage. This fits catalogs, lists and [relations between records](./design#causality-between-models).
- **A function** builds a graph per instance. The units and subscriptions take memory. That cost makes sense when each tab, file upload or complex form row has work of its own and a point at which that work ends.

The shared interface lets a caller select a dish and an order in the same way. Their write operations differ. An object reducer can update the price of a dish. An order total is derived from its lines and prices, so the caller changes a line and lets Effector recalculate the total. [Compare the two forms](./api#comparison).

::: details Related architectural ideas
A dictionary keyed by id is familiar from normalized state. [Selections](./lenses) build on the idea of lenses for reading and updating part of a value. Cascading deletion resembles relations in a relational database.

Instances also have something in common with actors. Each has an address, local state and commands. Effector's graph governs command delivery. The library provides no guarantee of a separate message queue per instance.

[How the models work](./design) explains the mechanisms and lists further reading.
:::
