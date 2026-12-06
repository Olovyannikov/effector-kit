# API reference: models

Every export of `@effector-tools/models`, one by one: the signature, the
parameters, the result and the edge cases. For an introduction read the
[overview](./keyed-models) first; this page is for looking things up.

| Entry point | Exports |
| --- | --- |
| `@effector-tools/models` | [`model`](#model), [`modelState`](#modelstate), [`resolveAlias`](#resolvealias), [`child`](#child), [`normalize`](#normalize), [`ref`](#ref), [`union`](#union), [`lens`](#lens), [`computed`](#computed), [`task`](#task) |
| `@effector-tools/models/react` | [`useModel`](#usemodel), [`childrenOf`](#childrenof), [`useInstance`](#useinstance), [`useInstanceIds`](#useinstanceids), [`useChildIds`](#usechildids), [`useChildren`](#usechildren), [`useComputed`](#usecomputed), [`useTaskPending`](#usetaskpending), [`useReferrerIds`](#usereferrerids), [`useUnionInstance`](#useunioninstance), [`useResolvedId`](#useresolvedid) |

Everything is created at module level, like any Effector unit. Properties
whose name starts with `~` are internal and are not part of the public API.

## model {#model}

```ts
function model<State extends object, Payloads = {}>(
  config: ModelConfig<State, Payloads>,
): Model<State, Payloads>;
```

Given a function, `model` describes a model with an interface: see
[model: a function](#model-setup). This section is about a collection of
data.

Creates a collection of instances addressed by id.

```ts
const Todos = model({
  name: 'todos',
  defaults: { title: '', completed: false },
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    renamed: (todo, title: string) =>
      todo.title === title ? todo : { ...todo, title },
  },
});
```

### Config

| Option | Type | Description |
| --- | --- | --- |
| `name` | `string` | required and unique: the sid of the state is `effector-models:<name>` |
| `defaults` | `State` | the values of a new instance; `State` is inferred from it |
| `events` | `Record<string, (state, payload) => State>` | instance events: pure reducers. The type of the payload is taken from the second argument |
| `autoCreate` | `boolean` | `update` and instance events addressed to a missing id are applied to `defaults` instead of going to `missed`. Default: `false` |
| `createId` | `(index: number) => string` | the id of an instance created by `add`, by its number (from one). Default: `<name>-<number>` |

A reducer that returns the same object means "nothing changed": no store
update, no `applied` fact, no rerender. A reducer that returns `null` deletes
the instance — with its aliases, the `deleted` fact and the cascade over
relations, like `delete`. With `autoCreate` this also means
that no instance is created.

### Stores

| Store | Type | Description |
| --- | --- | --- |
| `$state` | `StoreWritable<ModelState<State>>` | `{ ids, instances, aliases }`: the only writable store of the model, has a sid. Seed it with [`modelState`](#modelstate) |
| `$instances` | `Store<Record<string, State>>` | instances by real id |
| `$ids` | `Store<string[]>` | ids in the order of the model: creation order until `move` or `set` changes it. Updates only when the set or the order changes |
| `$aliases` | `Store<Record<string, string>>` | alias → real id |

### Commands

Every command is an `EventCallable`. Wherever an id is accepted, an array of
ids is accepted too (the type `Ids = string | readonly string[]`), and an
alias works in place of an id — except in `create`.

| Command | Payload | Behaviour |
| --- | --- | --- |
| `create` | `{ id, data? }` or an array | creates an instance from `defaults` and `data`. An existing id is replaced as a whole and keeps its position. An alias with this id is removed: a real id always wins |
| `add` | `data`, an array of them, or nothing | creates instances with ids the model gives itself — see `createId`. The ids are never reused, also after a deletion; `created` reports them |
| `upsert` | `{ id, data? }` or an array | merges `data` into an existing instance, or creates one from `defaults` and `data` |
| `set` | an array of `{ id, data? }` | replaces the collection with the list: instances that are not in it are deleted, new ones are created, the rest are replaced by `defaults` and `data`. An instance whose values did not change keeps its reference; the order of the ids becomes the order of the list. Ids are taken as they are, as in `create` |
| `update` | `{ id, data }` | `data` is a patch or a function `(state) => State`. Existing instances only; missing ids are reported in `missed` |
| `delete` | `Ids` | deletes the instances and their aliases. Missing ids are ignored |
| `rename` | `{ from, to }` | moves an instance to the id `to` in one step. It keeps its position, its aliases follow it, an instance that already lives under `to` is replaced. A missing `from` is reported in `missed` |
| `move` | `{ id, to }`, `{ id, before }` or `{ id, after }` | moves an instance in the order of the model. `to` is the position counted without the instance itself; outside the list it means the start or the end. `before` and `after` take the id of another instance. A missing instance or anchor is reported in `missed` |
| `clear` | — | deletes all instances and aliases |
| `alias` | `{ alias, id }` or an array | adds an alias; `id` may be another alias — the real id is stored. Skipped when the target does not exist or when an instance with the id `alias` exists. An existing alias is moved to the new target |
| `unalias` | `Ids` | removes aliases; instances stay |
| `events.<name>` | `{ id, payload }` | applies the reducer to every listed instance. `payload` is required when the reducer has a required second argument and may be omitted otherwise |

A patch in `update` always produces a new instance object, also when the
values are the same. To skip such writes, pass a function that returns the
same object.

Writes are synchronous. All of them are reducers of `$state`, so commands
launched one after another in one tick are applied in order and none is
lost.

### Facts

Facts are read-only events: they report what a write did. Subscribe to them
instead of the commands.

| Fact | Payload | Fires when |
| --- | --- | --- |
| `created` | `string[]` | instances appeared: through `create`, `upsert`, `set` or the first write with `autoCreate`. Contains the ids that did not exist before the write; replacing an existing instance is not reported |
| `deleted` | `string[]` | instances were removed by `delete`, `set`, `clear`, a lens or a cascade. Contains the real ids followed by their aliases — every id that stopped leading to an instance |
| `renamed` | `{ from, to }` | `rename` moved an instance; `from` is the real id |
| `applied` | `{ action, changes }` | `update` or an instance event changed at least one instance. `action` is `'update'` or the name of the event, `changes` is a list of `{ id, prev, next }` |
| `missed` | `{ action, ids }` | `update`, `rename`, `move` or an instance event was addressed to missing instances |

Replacing or merging into an existing instance with `create`, `upsert` or
`set` reports no fact. `applied` fires for every call — unlike
a `sample` with `source`, which sees only the last call of a tick. One write
gives at most one fact of each kind: a deletion together with its cascade
inside the same model is a single `deleted`.

### Other properties

| Property | Type | Description |
| --- | --- | --- |
| `name` | `string` | the name from the config |
| `defaults` | `State` | the defaults from the config |

## model: a function {#model-setup}

```ts
function model<Api>(
  create: (context: SetupContext) => Api,
  options?: { name?: string; serialize?: 'ignore'; destroyOnRemove?: boolean },
): NamedModel<Api>;
```

Experimental. Describes a [model with an interface](./keyed-models#setup):
`create` makes any units and returns the interface. Nothing is created until
the description is run. The result is a collection — `Keyed<Api>` — with
`single` and `keyed` of the description next to it. 

| Option | Type | Description |
| --- | --- | --- |
| `name` | `string` | a unique name: the sids of the collection are built from it. Optional when the Effector plugin has `@effector-tools/models` in its `factories`, or with `serialize: 'ignore'` |
| `serialize` | `'ignore'` | do not serialize the keys and the states of the instances of the collection |
| `destroyOnRemove` | `boolean` | destroy the units of an instance on `remove`, once no other scope has added the same key. Default: `true`. With `false` the units stay until `destroy(key)` |

Without a name, without the plugin and with a serialized collection, the
members of the collection throw, and only `single` and `keyed` work.
`keyed(name, { serialize, destroyOnRemove })` takes the same options.

| Member of `ModelSetup` | Type | Behaviour |
| --- | --- | --- |
| `single(name)` | `(name: string) => Api` | one instance: the units are created at the place of the call |
| `keyed(name, options?)` | `(name: string, options?: { serialize?: 'ignore'; destroyOnRemove?: boolean }) => Keyed<Api>` | a collection of instances by key |

`create` gets a context:

| Field | Type | Description |
| --- | --- | --- |
| `key` | `string \| null` | the key of the instance; `null` for a single one |
| `removed` | `Event<void>` | the instance goes away: removed from the collection, or the effect that owns it ended; never fires for a single one |
| `$active` | `Store<boolean>` | the instance is in the collection of the current scope; always `true` for a single one |

A collection, `Keyed<Api>`:

| Property | Type | Behaviour |
| --- | --- | --- |
| `name` | `string` | the name of the collection |
| `$keys` | `Store<string[]>` | the keys, in the order they were added |
| `$instances` | `Store<Record<string, InstanceState<Api>>>` | the states of the instances by key; a state is the values of the stores of the interface |
| `add` | `EventCallable<string \| readonly string[]>` | adds instances; a key that exists is skipped |
| `remove` | `EventCallable<string \| readonly string[]>` | removes instances; each learns about it from `removed` of its context |
| `removed` | `Event<string[]>` | a fact: the keys that were in the collection and are removed |
| `instance(key)` | `(key: string) => Api` | the units of one instance: created by `add`, or on the first read for a key from `fork({ values })`, then cached. Throws for a key whose units are destroyed |
| `api.<name>` | `EventCallable<{ key, params } \| { key, params }[]>` | a callable event or an effect of the interface, addressed by key; a key that is not in the collection is ignored |
| `any.<name>` | `Event<{ key, payload }>` | an event of the interface from every instance |
| `destroy(key)` | `(key: string) => void` | destroys the units of an instance and of its nested instances by hand — for a collection with `destroyOnRemove: false` |
| `effect(handler)` | `(handler: (run, params) => result) => Effect<Params, Result>` | an [effect that owns an instance](./keyed-models#setup-effect): the instance lives while the effect runs. `run` is `{ key, api, once, state, signal, call }`. What happens on every call is described in [How `effect` works](./keyed-models#setup-effect-how) |
| `spawn.<name>(params)` | `(params) => Promise<Done>` | an effect of the interface called on an [instance that lives for one call](./keyed-models#setup-spawn); call it inside the handler of an effect |

`run`, what the handler of [`effect(handler)`](#model-setup) gets:

| Field | Type | Behaviour |
| --- | --- | --- |
| `key` | `string` | the key of the instance, unique for every call |
| `api.<name>` | a function | a callable unit of the instance, bound to the scope of the call |
| `once(name)` | `Promise<payload>` | the next firing of an event of the instance; rejects with an error named `AbortError` if the instance is removed first |
| `state()` | `Promise<state \| undefined>` | the current state of the instance; `undefined` once it was removed |
| `signal` | `AbortSignal` | aborted when the instance is removed before the effect ends |
| `call(fn)` | `Promise<result>` | runs a function in the scope of the call at any moment, also after `await` |

- The sid of the keys is `effector-models:<name>:keys`, of the states —
  `effector-models:<name>:instances`. A store of an instance is serialized
  when it has a sid; `effector-models:<name>:<key>|` is added in front of it.
- `create` must be pure: it is called once per instance and once more to
  learn the shape of the interface.
- The units of an instance are shared between scopes, and the state is not.
  The [limits](./keyed-models#limits) are listed in the guide.

## modelState {#modelstate}

```ts
function modelState<State>(
  instances: Record<string, State>,
  aliases?: Record<string, string>,
): ModelState<State>;
```

Builds a value for `$state` from a dictionary of instances — for
`fork({ values })` in tests and for hydration. The order of the ids is the
order of the keys.

```ts
const scope = fork({
  values: [
    [Todos.$state, modelState({ a: { title: 'A', completed: false } })],
  ],
});
```

## resolveAlias {#resolvealias}

```ts
function resolveAlias(aliases: Record<string, string>, id: string): string;
```

The real id for an id that may be an alias; an id without an alias is
returned as is. Useful inside `sample`:

```ts
sample({
  clock: chatOpened,
  source: Chats.$aliases,
  fn: (aliases, routeId) => resolveAlias(aliases, routeId),
  target: messagesRequested,
});
```

## child {#child}

```ts
function child<Parent extends object, State extends object>(config: {
  parent: ModelLike<Parent>;
  model: ModelLike<State>;
  key: keyof State; // a field typed `string` or `string | null`
}): Child<State>;
```

Declares that the instances of `model` belong to the instances of `parent`.

| Option | Description |
| --- | --- |
| `parent` | the model of the parents |
| `model` | the model of the children; may be the same model — that is a tree |
| `key` | the field of a child with the id (or an alias) of its parent. Its type must be `string` or `string \| null`; `null` means "no parent" |

| Result | Type | Description |
| --- | --- | --- |
| `model` | `ModelLike<State>` | the model of the children |
| `key` | `string` | the field of a child with the id of its parent |
| `$idsByParent` | `Store<Record<string, string[]>>` | ids of the children by the real id of the parent, in the order of the model of the children |
| `parent.$aliases` | `Store<Record<string, string>>` | the aliases of the parent; the hooks use them |

Behaviour:

- deleting or clearing parents deletes their children; in a tree the whole
  branch goes
- `parent.rename` rewrites the key of the children
- a child written after the parent was deleted in the same tick is kept: it
  belongs to the new parent with that id

## normalize {#normalize}

```ts
function normalize(model, spec): { set; upsert };
```

Puts a nested document — an answer of a backend where children lie inside
their parents — into models with one event.

```ts
const dishes = child({ parent: Restaurants, model: Dishes, key: 'restaurant' });

const menu = normalize(Restaurants, {
  id: (restaurant: RestaurantDto) => restaurant.name,
  nested: {
    dishes: {
      relation: dishes,
      // a dish name is unique only inside its restaurant
      id: (dish, { parentId }) => `${parentId}/${dish.name}`,
    },
  },
});

sample({ clock: loadRestaurantsFx.doneData, target: menu.set });
```

| Option | Description |
| --- | --- |
| `id` | `(item, { parentId, index }) => string`: the id of the instance. `parentId` is `null` at the top level |
| `data` | optional `(item, context) => Partial<State>`: the data of the instance. By default — the item without its nested lists |
| `nested` | optional: a key of the item with a list → where the list goes |

A nested list is described by a [`child`](#child) relation and the same
options:

| Option | Description |
| --- | --- |
| `relation` | the relation: the instances go to its model, and its key — the field with the id of the parent — is filled by itself |
| `id`, `data`, `nested` | as above; `parentId` is always a string here |
| `recursive` | `true` instead of `id`, `data` and `nested`: the children are arranged like this level. This is a tree of any depth |

| Result | Type | Description |
| --- | --- | --- |
| `set` | `EventCallable<Input[]>` | replaces the content of every model the document touches, as `model.set`: what is gone is deleted, what is new is created, what did not change keeps its reference |
| `upsert` | `EventCallable<Input \| Input[]>` | merges the document into the models, as `model.upsert`; deletes nothing |

- Instances appear in the order the document is walked: a parent, then its
  children.
- Every model gets its own write from the same event. A tree is one model
  on every level: its instances are gathered into one list.
- The type of an item is taken from the annotation of the first argument of
  `id`; the items of nested lists are inferred from it.

## ref {#ref}

```ts
function ref<State extends object, Target>(config: {
  from: ModelLike<State>;
  field: keyof State; // a field typed `Item | null` or `Item[]`
  to: Target; // a model or a union
}): Ref<Target>;
```

Keeps a field with references consistent. The field stays ordinary data;
the result gives the reverse lookup.

| Option | Description |
| --- | --- |
| `from` | the model that stores the references |
| `field` | the field: one reference (`Item \| null`) or a list (`Item[]`). A single reference must allow `null` |
| `to` | the target: a model (`Item` is `string`) or a [union](#union) (`Item` is `{ kind, id }`) |

| Result | Type | Description |
| --- | --- | --- |
| `to` | `Target` | the target as passed |
| `$idsByTarget` | `Store<Record<string, string[]>>` | who refers to a target: the ids of the instances of `from` by the real id of the target, in the order of `from`. For a union — `Store<{ [kind]: Record<string, string[]> }>`. Created on first access |

Behaviour:

- a deleted target disappears from lists; a single reference becomes `null`
- a renamed target is renamed in the references; the other fields of a union
  reference are kept
- a reference may store an alias of the target and is still cleaned up
- a reference written after the fact in the same tick is kept. A list
  rewritten after the fact is kept as a whole

## union {#union}

```ts
function union<Models extends Record<string, ModelLike<any>>>(
  models: Models,
): Union<Models>;
```

Several models as one collection: an instance is addressed by
`{ kind, id }`, where `kind` is a key of `models`.

| Property | Type | Description |
| --- | --- | --- |
| `models` | `Models` | the models as passed |
| `$instances` | `Store<{ [kind]: Record<string, State> }>` | the instances of every model |
| `$aliases` | `Store<{ [kind]: Record<string, string> }>` | the aliases of every model |
| `create` | `EventCallable<{ kind, id, data? } \| Array>` | routed to `create` of the model of that kind |
| `upsert` | `EventCallable<{ kind, id, data? } \| Array>` | routed to `upsert` |
| `delete` | `EventCallable<{ kind, id } \| Array>` | routed to `delete` |

A union has no state of its own. To update an instance or to call its
events, use the model of its kind, or [`useModel`](#usemodel) in a
component. A union is accepted by [`ref`](#ref) as a target.

## lens {#lens}

```ts
function lens<State extends object, Payloads>(
  model: Model<State, Payloads>,
): Lens<State, Payloads>;
```

A lens describes a selection of instances. `lens(Model)` selects all of
them; the methods below narrow the selection and return a new lens. See the
[tutorial](./lenses).

| Method | Selects |
| --- | --- |
| `where((state, id) => boolean)` | the instances for which the predicate is true |
| `where(source, (state, source, id) => boolean)` | the same, with the value of a source: a store or an object of stores, as in `combine` |
| `only(ids)` | the instances with the given ids, in the order of the model |
| `sortBy((a, b) => number)` | the same instances in the order of the comparator, as in `Array.prototype.sort`; equal ones stay in the order of the model. The model itself is not changed. Takes a source too: `sortBy(source, (a, b, source) => number)` |
| `first()` | the first of the selected |
| `last()` | the last of the selected |

| Property | Type | Description |
| --- | --- | --- |
| `$ids` | `Store<string[]>` | the selected ids; updates only when the set or the order changes |
| `$items` | `Store<State[]>` | the selected instances; updates only when one of them changes |
| `$count` | `Store<number>` | how many are selected |
| `update` | `EventCallable<Partial<State> \| ((state: State) => State)>` | a patch or a function for every selected instance |
| `delete` | `EventCallable<void>` | deletes the selected; reported in `deleted` |
| `events.<name>` | `EventCallable<Payload>` | the instance event for every selected; the payload is the payload of the reducer, without an id |
| `field(key)` | `FieldLens<State[K]>` | a lens on one field of the selected |

| `field(key)` | Type | Description |
| --- | --- | --- |
| `$values` | `Store<Value[]>` | the field of the selected, in their order |
| `set` | `EventCallable<Value>` | writes the value into every selected instance |
| `over` | `EventCallable<(value: Value) => Value>` | applies a function to the field |

- The selection is computed at the moment of the write, from the current
  state, so an event of a lens goes into `target` without `source`.
- Writes are reported in `applied`: with the name of the event for
  `events.<name>`, with `'update'` for `update`, `set` and `over`.
- `set` and `over` skip the instances whose field already has the value.
- Stores and events are created on first access.
- A lens with a source reads it the way a `sample` with `source` does: the
  same event of such a lens called several times in one tick is applied
  once, with the last payload.

## computed {#computed}

```ts
function computed(model, fn): Computed<Result>;
function computed(model, source, fn): Computed<Result>;
```

A value computed for every instance of a model: the price of an order line,
the errors of a passenger, the counters of a todo.

```ts
const rows = computed(OrderLines, Dishes.$instances, (line, menu, id) => ({
  id,
  total: (menu[line.dish]?.price ?? 0) * line.amount,
}));

rows.$instances; // Store<Record<id, { id: string; total: number }>>
```

| Argument | Description |
| --- | --- |
| `model` | a model, or another computed value — anything with `$instances`, `$ids` and `$aliases` |
| `source` | optional: a store or an object of stores, as in `combine`. This is how a value sees other models |
| `fn` | `(state, id, get) => Result`, or `(state, source, id, get) => Result` with a source |

| Result | Type | Description |
| --- | --- | --- |
| `$instances` | `Store<Record<string, Result>>` | the values by the id of the instance |
| `$ids` | `Store<string[]>` | the ids of the model |
| `$aliases` | `Store<Record<string, string>>` | the aliases of the model |

- The function runs again only for the instances that changed. A change of
  the source runs it for all of them.
- A result with the same fields (compared one level deep) keeps its
  reference, so subscribers do not rerender.
- `get(id)` gives the value of another instance of the same computation —
  for values over a branch of a tree. A value that reads itself through
  `get` throws.
- A computed value is read-only: there is nothing to write into.
- In React use [`useComputed`](#usecomputed), or pass the computed value to
  `related` of [`useModel`](#usemodel).

When the function uses `get`, annotate its result: the type cannot be
inferred from a function that refers to its own result.

```ts
const stats = computed(
  Todos,
  todos.$idsByParent,
  (todo, idsByParent, id, get): { total: number } => ({
    total: (idsByParent[id] ?? []).reduce(
      (sum, child) => sum + (get(child)?.total ?? 0) + 1,
      0,
    ),
  }),
);
```

## task {#task}

```ts
function task(model, { effect, map? }): Task<Params, Done, Fail>;
```

Work over an instance of a model: an effect that runs for one instance, with
at most one run per instance.

```ts
const submission = task(Orders, {
  effect: submitOrderFx,
  map: ({ id }, dishes: DishOrder[]) => ({ restaurant: id, dishes }),
});
```

| Parameter | Description |
| --- | --- |
| `model` | the model whose instances the work belongs to |
| `effect` | the effect that does the work. In tests it is replaced as usual, with `fork({ handlers })` |
| `map` | optional: `({ id, state, params }) => effectParams`. `id` is the real id, `state` is the instance at the moment of the start. Without `map` the effect gets `params` as they are. The parameters of the start also come as the second argument, so their type is given once: `({ id }, params: Draft) => …` |

| Field | Type | Description |
| --- | --- | --- |
| `start` | `EventCallable<{ id, params }>` | starts the work over an instance, by its id or an alias. Does nothing while the instance has a run or when there is no such instance. `params` is omitted when the task has none |
| `$pending` | `Store<{ [id]: true }>` | the instances that have a run |
| `done` | `Event<{ id, params, result }>` | a run finished |
| `failed` | `Event<{ id, params, error }>` | a run failed |

- Deleting an instance takes its run off, and the result is dropped: neither
  `done` nor `failed` fires. The effect itself keeps working.
- `rename` moves the run to the new id.
- Several `start` calls in one tick are all handled; only a repeated `start`
  of a busy instance is ignored.
- A task does not cancel a request and does not write optimistically: that
  is a [model with an interface](./keyed-models#setup).
- In React use [`useTaskPending`](#usetaskpending).

## React

Import from `@effector-tools/models/react`. The hooks work with the scope
from `Provider` of `effector-react`. Everywhere an id is accepted, an alias
works too; `null` and `undefined` mean "no instance".

### useModel {#usemodel}

```ts
function useModel(model, id, related?): ModelView & RelatedValues;
function useModel(union, ref): UnionModelView | undefined;
```

Everything about one instance in one hook.

| Argument | Description |
| --- | --- |
| `model` | a model |
| `id` | `string \| null \| undefined` |
| `related` | optional: an object whose values are a [`child`](#child) relation (gives the ids of the children) or [`childrenOf`](#childrenof) (gives the children or a value selected from them), or a [`computed`](#computed) value (gives the value of this instance). The keys `id`, `exists`, `state`, `events`, `update` and `remove` are reserved. Keep the set of keys constant between renders |

| Field | Type | Description |
| --- | --- | --- |
| `id` | `string \| null` | the real id, also when an alias was passed |
| `exists` | `boolean` | whether the instance exists |
| `state` | `State \| undefined` | the instance |
| `events.<name>` | `(payload) => void` | instance events bound to the id and the scope |
| `update` | `(data) => void` | a patch or a function, as in `model.update` |
| `remove` | `() => void` | deletes the instance |
| your keys | `string[]`, the selected value or the computed value | the values requested in `related` |

The component rerenders when the instance changes or when a requested value
changes. The actions keep their references while the id is the same.

With a union the second argument is a reference `{ kind, id }`, and the
result is `undefined` when there is no such instance. Otherwise it is
`{ kind, id, state, events, update, remove }`, narrowed by `kind`.

### childrenOf {#childrenof}

```ts
function childrenOf(relation): ChildrenSpec<State, State[]>;
function childrenOf(relation, selector, isEqual?): ChildrenSpec<State, Selected>;
```

For `related` of `useModel`: the children of the instance, or a value
selected from them — a sum, a counter. Pass a stable `selector` (declared
outside the component) to avoid re-subscribing.

### useInstance {#useinstance}

```ts
function useInstance(model, id): State | undefined;
function useInstance(model, id, selector, isEqual?): Selected;
```

One instance, or a value selected from it. The component is subscribed to
its own instance only. `selector` receives `undefined` when the instance
does not exist; `isEqual` defaults to `Object.is`.

### useInstanceIds {#useinstanceids}

```ts
function useInstanceIds(model): string[];
```

The ids of the model. Rerenders only when their set or order changes.
Accepts anything with `$ids` — a model or a [lens](#lens).

### useChildIds {#usechildids}

```ts
function useChildIds(relation, parentId): string[];
```

The ids of the children of one parent; an empty array when there are none or
when `parentId` is `null`. Rerenders only when their set or order changes.

### useChildren {#usechildren}

```ts
function useChildren(relation, parentId): State[];
function useChildren(relation, parentId, selector, isEqual?): Selected;
```

The children of one parent, or a value selected from them. Without a
selector the array keeps its reference until one of the children changes;
with a selector the component rerenders only when the selected value
changes.

### useComputed {#usecomputed}

```ts
function useComputed(computed, id): Result | undefined;
```

The [computed value](#computed) of one instance, by its id or an alias.
The component is subscribed to its own value only.

### useTaskPending {#usetaskpending}

```ts
function useTaskPending(task, id): boolean;
```

Whether a [task](#task) has a run for the instance, by its id or an alias.
The component re-renders only when the answer for its instance changes.

### useReferrerIds {#usereferrerids}

```ts
function useReferrerIds(relation, targetId): string[];
function useReferrerIds(relation, { kind, id }): string[]; // a union target
```

The ids of the instances that refer to a target of a [`ref`](#ref)
relation; an empty array when there are none. Rerenders only when their set
or order changes.

### useUnionInstance {#useunioninstance}

```ts
function useUnionInstance(union, ref): { kind, id, state } | undefined;
```

An instance by a reference `{ kind, id }`; `id` in the result is the real
id. The type of `state` is narrowed by `kind`.

### useResolvedId {#useresolvedid}

```ts
function useResolvedId(model, id: string): string;
function useResolvedId(model, id: string | null | undefined): string | null;
```

The real id for an id that may be an alias. Accepts anything with
`$aliases`.

## Solid

::: warning Experimental
These bindings are covered by tests, but no example application uses them
yet. Their API may change in a minor version.
:::

Import from `@effector-tools/models/solid`. The hooks work with the scope
from `Provider` of `effector-solid` (Solid 1.x). The set of hooks and
their arguments are the same as [in React](#react); the differences:

```ts
type MaybeAccessor<T> = T | (() => T);

function useModel(model, id: MaybeAccessor<Id>, related?): ModelView & RelatedValues;
function useModel(union, ref: MaybeAccessor<Ref>): () => UnionModelView | undefined;
function useInstance(model, id: MaybeAccessor<Id>, selector?, isEqual?): () => Selected;
```

| | React | Solid |
| --- | --- | --- |
| id, parent id, reference | a value | a value or a function that reads it |
| `useModel(model, id, related?)` | an object, new when something changed | one object; its properties are tracked when read, like `props` |
| `useModel(union, ref)` and the other hooks | a value | an accessor |
| actions | bound to the id of the render | read the id at the moment of the call |
| the set of keys in `related` | must be constant | fixed at the call |

An accessor changes exactly when the React hook would rerender: on a change
of its own instance, of the set of ids, of the selected value.

## Vue

::: warning Experimental
These bindings are covered by tests, but no example application uses them
yet. Their API may change in a minor version.
:::

Import from `@effector-tools/models/vue`. The hooks work with the scope
given to `EffectorScopePlugin` of `effector-vue/composition` (Vue 3.4 and
later). The set of hooks and their arguments are the same as
[in React](#react); the differences:

```ts
function useModel(model, id: MaybeRefOrGetter<Id>, related?): ModelView & RelatedValues;
function useModel(union, ref: MaybeRefOrGetter<Ref>): ComputedRef<UnionModelView | undefined>;
function useInstance(model, id: MaybeRefOrGetter<Id>, selector?, isEqual?): ComputedRef<Selected>;
```

| | React | Vue |
| --- | --- | --- |
| id, parent id, reference | a value | a value, a ref or a getter |
| `useModel(model, id, related?)` | an object, new when something changed | one plain object; its properties are tracked when read |
| `useModel(union, ref)` and the other hooks | a value | a `ComputedRef` |
| actions | bound to the id of the render | read the id at the moment of the call |
| the set of keys in `related` | must be constant | fixed at the call |

A `ComputedRef` changes exactly when the React hook would rerender.

## Types

| Type | Description |
| --- | --- |
| `Model<State, Payloads>` | the result of `model` |
| `ModelSetup<Api>`, `Keyed<Api>` | a model described by a function and its collection by key: see [model: a function](#model-setup) |
| `SetupContext` | what the function of a description gets: `{ key, removed, $active }` |
| `SpawnApi<Api>` | the type of `spawn` of a collection |
| `NamedModel<Api>` | the result of `model(create, options?)`: `Keyed<Api>` with `single` and `keyed` |
| `SetupOptions`, `KeyedOptions` | the options of `model(create, options)` and of `keyed(name, options)` |
| `Run<Api>` | an instance brought up for the time of an effect, as its handler sees it |
| `InstanceState<Api>` | the state of an instance: the values of the stores of its interface under the same names |
| `KeyedApi<Api>`, `KeyedEvents<Api>` | the types of `api` and `any` of a collection |
| `ModelApi` | the constraint on an interface: an object of any units |
| `ModelConfig<State, Payloads>` | the argument of `model` |
| `ModelLike<State>` | the part of a model the relations need: a model with any instance events fits |
| `ModelState<State>` | `{ ids: string[]; instances: Record<string, State>; aliases: Record<string, string>; lastId?: number }`. `lastId` — the number of the last id given by `add` — appears with the first `add` |
| `Instances<State>` | `Record<string, State>` |
| `Ids` | `string \| readonly string[]` |
| `Reducer<State, Payload>` | `(state: State, payload: Payload) => State \| null` |
| `Reducers<State, Payloads>` | reducers by the types of their payloads |
| `CreateParams<State>` | `{ id: string; data?: Partial<State> }` |
| `UpdateParams<State>` | `{ id: Ids; data: Partial<State> \| ((state: State) => State) }` |
| `RenameParams` | `{ from: string; to: string }` |
| `MoveParams` | `{ id: string }` with one of `to: number`, `before: string`, `after: string` |
| `AliasParams` | `{ alias: string; id: string }` |
| `InstanceEventParams<Payload>` | `{ id: Ids; payload: Payload }`; `payload` is optional when the reducer does not require it |
| `Applied<State>` | `{ action: string; changes: { id: string; prev: State; next: State }[] }` |
| `Missed` | `{ action: string; ids: string[] }` |
| `Child<State>`, `ChildConfig<Parent, State>` | the result and the argument of `child` |
| `Normalizer<Input>`, `NormalizeSpec`, `NestedSpec`, `NormalizeContext`, `NestedContext` | the result of `normalize`, its description of a level and of a nested list, and the second argument of `id` and `data` |
| `Ref<Target>`, `RefConfig<State, Target>` | the result and the argument of `ref` |
| `Referrers` | `Record<string, string[]>`: referring ids by the id of the target |
| `StateOf<M>` | the type of an instance of a model: `StateOf<typeof Todos>` |
| `Union<Models>`, `UnionModels` | the result and the argument of `union` |
| `UnionRef<Models>` | `{ kind, id }` for every key of the union |
| `UnionCreateParams<Models>` | `{ kind, id, data? }` for every key of the union |
| `UnionInstances<Models>` | the value of `union.$instances` |
| `Lens<State, Payloads>`, `FieldLens<Value>` | the result of `lens` and of `lens.field` |
| `Computed<Result>`, `ComputedTarget<State>`, `ComputedGet<Result>` | the result of `computed`, what it is built over and the type of `get` |
| `LensSource`, `LensSourceValue<Source>` | a source of a lens — a store or an object of stores — and its value |
| `ModelView`, `UnionModelView`, `UnionInstance`, `ChildrenSpec` | the results of the hooks; exported from `/react` |

`StateOf` gives the type of an instance without declaring it separately:

```ts
type Todo = StateOf<typeof Todos>;
```
