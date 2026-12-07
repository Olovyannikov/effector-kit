# API reference: models

Every export of `@effector-tools/models`, one by one: the signature, the
parameters, the result and the edge cases. For an introduction read the
[overview](./models) first; this page is for looking things up.

| Entry point | Exports |
| --- | --- |
| `@effector-tools/models` | [`model`](#model), [`collection`](#collection), [`collectionState`](#collectionstate), [`resolveAlias`](#resolvealias), [`child`](#child), [`normalize`](#normalize), [`ref`](#ref), [`union`](#union), [`lens`](#lens), [`computed`](#computed) |
| `@effector-tools/models/react` | [`useModel`](#usemodel), [`useCollection`](#usecollection), [`childrenOf`](#childrenof), [`useInstance`](#useinstance), [`useInstanceIds`](#useinstanceids), [`useChildIds`](#usechildids), [`useChildren`](#usechildren), [`useComputed`](#usecomputed), [`useReferrerIds`](#usereferrerids), [`useUnionInstance`](#useunioninstance), [`useResolvedId`](#useresolvedid) |
| `@effector-tools/models/solid` | the same hooks for [Solid](#solid), and the type `MaybeAccessor` |
| `@effector-tools/models/vue` | the same hooks for [Vue](#vue) |

Everything is created at module level, like any Effector unit. Properties
whose name starts with `~` are internal and are not part of the public API.

## collection {#collection}

```ts
function collection<State extends object, Payloads = {}>(
  config: CollectionConfig<State, Payloads>,
): Collection<State, Payloads>;
```

Creates a collection: plain records of one shape addressed by id. For units
per instance use a [model](#model).

```ts
const Todos = collection({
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
| `$state` | `Store<CollectionState<State>>` | `{ ids, instances, aliases }`: the state of the collection in one store with a sid. Read-only: the commands write it. Seed it with `seed` |
| `$instances` | `Store<Record<string, State>>` | instances by real id |
| `$ids` | `Store<string[]>` | ids in the order of the model: creation order until `move` or `set` changes it. Updates only when the set or the order changes |
| `$aliases` | `Store<Record<string, string>>` | alias → real id |

### Commands

Every command is an `EventCallable`. Wherever an id is accepted, an array of
ids is accepted too (the type `Ids = string | readonly string[]`), and an
alias works in place of an id — except in `create`.

| Command | Payload | Behaviour |
| --- | --- | --- |
| `create` | `{ id, data? }` or an array | creates an instance from `defaults` and `data`. An existing id is replaced as a whole and keeps its position — unlike `create` of a [model](#model), which skips it. An alias with this id is removed: a real id always wins |
| `add` | `data`, an array of them, or nothing | creates instances with ids the model gives itself — see `createId`. The ids are never reused, also after a deletion; `created` reports them |
| `addFx` | as for `add` | an effect: the same as `add`, and its result is the ids it gave, in the order of the data. A copy made with `attach` gets the ids of its own calls only |
| `upsert` | `{ id, data? }` or an array | merges `data` into an existing instance, or creates one from `defaults` and `data` |
| `set` | an array of `{ id, data? }` | replaces the collection with the list: instances that are not in it are deleted, new ones are created, the rest are replaced by `defaults` and `data`. An instance whose values did not change keeps its reference; the order of the ids becomes the order of the list. Ids are taken as they are, as in `create` |
| `update` | `{ id, data }` | `data` is a patch or a function `(state) => State`. Existing instances only; missing ids are reported in `missed` |
| `delete` | `Ids` | deletes the instances and their aliases. Missing ids are ignored |
| `rename` | `{ from, to }` | moves an instance to the id `to` in one step. It keeps its position, its aliases follow it, an instance that already lives under `to` is deleted first — with `deleted`, its children and the refs to it, as by `delete`. A missing `from` is reported in `missed` |
| `move` | `{ id, to }`, `{ id, before }` or `{ id, after }` | moves an instance in the order of the model. `to` is the position counted without the instance itself; outside the list it means the start or the end. `before` and `after` take the id of another instance. A missing instance or anchor is reported in `missed` |
| `clear` | — | deletes all instances and aliases |
| `at(id)` | a store of `string \| null` or a string | not a command: returns `{ $state, events }` of one instance — its state or `null`, and its events without an id. [One instance by an id from a store](./models#setup-at) |
| `alias` | `{ alias, id }` or an array | adds an alias; `id` may be another alias — the real id is stored. Skipped when the target does not exist or when an instance with the id `alias` exists. An existing alias is moved to the new target |
| `unalias` | `Ids` | removes aliases; instances stay. The removed aliases go to `deleted` |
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
| `created` | `string[]` | instances appeared: through `create`, `add`, `upsert`, `set` or the first write with `autoCreate`. Contains the ids that did not exist before the write; replacing an existing instance is not reported |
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
| `seed(instances, aliases?, lastId?)` | `[store, CollectionState]` | an initial state for `fork({ values: [Todos.seed({ a: { ... } })] })`. The order of the ids is the order of the keys; `lastId` is the number `add` goes on from |
| `restore` | `EventCallable<CollectionState<State>>` | replaces the whole state without facts and without checking relations: for persistence and undo by a snapshot |

## model {#model}

```ts
function model<Api>(
  create: (context: SetupContext) => Api,
  options?: { name?: string; serialize?: 'ignore'; destroyOnDelete?: boolean },
): NamedModel<Api>;
```

Describes a [model with an interface](./models#setup):
`create` makes any units and returns the interface. Nothing is created until
the description is run. The result is the model — `Model<Api>` — with
`single` and `keyed` of the description next to it. 

| Option | Type | Description |
| --- | --- | --- |
| `name` | `string` | a unique name: the sids of the model are built from it. Optional when the Effector plugin has `@effector-tools/models` in its `factories`, or with `serialize: 'ignore'` |
| `serialize` | `'ignore'` | do not serialize the keys and the states of the instances |
| `destroyOnDelete` | `boolean` | destroy the units of an instance on `delete`, once no other scope has added the same key. Default: `true`. With `false` the units stay until `destroy(key)` |

Without a name, without the plugin and with serialized instances, the
members of the model throw, and only `single` and `keyed` work.
`keyed(name, { serialize, destroyOnDelete })` takes the same options.

| Member of `ModelSetup` | Type | Behaviour |
| --- | --- | --- |
| `single(name)` | `(name: string) => Api` | one instance: the units are created at the place of the call |
| `keyed(name, options?)` | `(name: string, options?: { serialize?: 'ignore'; destroyOnDelete?: boolean }) => Model<Api>` | the model run by key with this name |

`create` gets a context:

| Field | Type | Description |
| --- | --- | --- |
| `id` | `string \| null` | the id of the instance; `null` for a single one |
| `deleted` | `Event<void>` | the instance is deleted from the model — by `delete`, or because the effect that owns it ended; never fires for a single one |
| `$active` | `Store<boolean>` | the instance is in the model in the current scope; always `true` for a single one |

The model, `Model<Api>`:

| Property | Type | Behaviour |
| --- | --- | --- |
| `name` | `string` | the name of the model |
| `$ids` | `Store<string[]>` | the ids, in the order the instances were created |
| `$instances` | `Store<Record<string, InstanceState<Api>>>` | the states of the instances by id; a state is the values of the stores of the interface |
| `create` | `EventCallable<string \| readonly string[]>` | creates instances with these ids; an id that exists is skipped — unlike `create` of a [collection](#collection), which replaces it |
| `delete` | `EventCallable<string \| readonly string[]>` | deletes instances; each learns about it from `deleted` of its context |
| `deleted` | `Event<string[]>` | a fact: the ids that were in the model and are deleted |
| `instance(id)` | `(id: string) => Api` | the units of one instance: created by `create`, or on the first read for an id from `fork({ values })`, then cached. After `delete` the units are destroyed, and the next read creates new ones |
| `events.<name>` | `EventCallable<{ id, payload } \| { id, payload }[]>` | a callable event or an effect of the interface; `id` is one id or several, as for an instance event of a collection. An id that is not in the model is ignored |
| `emitted.<name>` | `Event<{ id: string; payload }>` | an event of the interface — callable or derived — on every firing inside any instance, with the id of that instance. [Events from instances](./models#setup-emitted) |
| `destroy(id)` | `(id: string) => void` | destroys the units of an instance and of its nested instances by hand — for a model with `destroyOnDelete: false` |
| `effect(handler, config?)` | `(handler: (run, params) => result, { key? }) => Effect<Params, Result>` | an [effect that owns an instance](./models#setup-effect): the instance lives while the effect runs. `key: params => string` gives the instance [an id of your own](./models#setup-effect-key); a taken one fails the call with `KeyTakenError`. `run` is `{ api, once, signal, call }`. What happens on every call is described in [How `effect` works](./models#setup-effect-how) |
| `at(id)` | `(id: string \| Store<string \| null>) => { $state, events }` | [one instance by an id from a store](./models#setup-at): its state or `null`, and its events and effects without an id |
| `spawn.<name>(params, config?)` | `(params, { key? }) => Promise<Done>` | an effect of the interface called on an [instance that lives for one call](./models#setup-spawn); call it inside the handler of an effect. `key` is the id of the instance, as for `effect` |

`run`, what the handler of [`effect(handler)`](#model) gets:

| Field | Type | Behaviour |
| --- | --- | --- |
| `api.<name>` | `(payload) => void \| Promise<Done>` | the callable events and effects of the instance, bound to the scope of the call: they work after `await` too |
| `once(name)` | `Promise<payload>` | the next firing of an event of the instance; rejects with an error named `AbortError` if the instance is deleted first |
| `signal` | `AbortSignal` | aborted when the instance is deleted before the effect ends |
| `call(fn)` | `Promise<result>` | runs a function in the scope of the call at any moment, also after `await` |

- The sid of the keys is `effector-models:<name>:ids`, of the states —
  `effector-models:<name>:instances`. A store of an instance is serialized
  when it has a sid; `effector-models:<name>:<key>|` is added in front of it.
- `create` must be pure: it is called once per instance and once more to
  learn the shape of the interface.
- The units of an instance are shared between scopes, and the state is not.
  The [limits](./models#limits) are listed in the guide.

## collectionState {#collectionstate}

```ts
function collectionState<State>(
  instances: Record<string, State>,
  aliases?: Record<string, string>,
  lastId?: number,
): CollectionState<State>;
```

Builds a value for `$state` from a dictionary of instances. The order of the
ids is the order of the keys. For `fork({ values })` with a list of pairs
`Todos.seed(...)` is shorter; `collectionState` is for values by sid and for
`restore`.

```ts
// The same as `Todos.seed(...)`, for the form of values by sid.
const scope = fork({
  values: {
    [Todos.$state.sid!]: collectionState({ a: { title: 'A', completed: false } }),
  },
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
  parent: CollectionLike<Parent>;
  children: CollectionLike<State>;
  key: keyof State; // a field typed `string` or `string | null`
}): Child<State>;
```

Declares that the instances of `children` belong to the instances of `parent`.

| Option | Description |
| --- | --- |
| `parent` | the collection of the parents |
| `children` | the collection of the children; may be the same collection — that is a tree |
| `key` | the field of a child with the id (or an alias) of its parent. Its type must be `string` or `string \| null`; `null` means "no parent" |

| Result | Type | Description |
| --- | --- | --- |
| `children` | `CollectionLike<State>` | the collection of the children |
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
function normalize(collection, spec): { set; upsert };
```

Puts a nested document — an answer of a backend where children lie inside
their parents — into models with one event.

```ts
const dishes = child({ parent: Restaurants, children: Dishes, key: 'restaurant' });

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
  from: CollectionLike<State>;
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
function union<Models extends Record<string, CollectionLike<any>>>(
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
events, use the model of its kind, or [`useCollection`](#usecollection) in a
component. A union is accepted by [`ref`](#ref) as a target.

## lens {#lens}

```ts
function lens<State extends object, Payloads>(
  model: Collection<State, Payloads>,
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
function computed(collection, fn): Computed<Result>;
function computed(collection, source, fn): Computed<Result>;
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
| `collection` | a collection, or another computed value — anything with `$instances`, `$ids` and `$aliases` |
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
  `related` of [`useCollection`](#usecollection).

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

## React

Import from `@effector-tools/models/react`. The hooks work with the scope
from `Provider` of `effector-react`. Everywhere an id is accepted, an alias
works too; `null` and `undefined` mean "no instance".

What a hook gives for an id that is not there:

| Hook | No instance |
| --- | --- |
| `useModel(model, id)` | `null` |
| `useCollection(collection, id)` | the view with `exists: false` and `state: undefined`; the actions do nothing |
| `useCollection(union, ref)`, `useUnionInstance` | `undefined` |
| `useInstance`, `useComputed` | `undefined`, or the selector called with `undefined` |
| `useChildIds`, `useChildren`, `useReferrerIds` | an empty list |

### useModel {#usemodel}

```ts
function useModel(model, id): ModelView<Api> | null;
```

One instance of a [model](#model): the values of the stores of its interface
and its events and effects under the same names. `null` when the id is
`null`, `undefined` or not in the model — render then neither reads nor
creates the units of the instance. A model has no aliases.

| Field | Type | Description |
| --- | --- | --- |
| a store of the interface | its value | from `$instances` of the model |
| an event or an effect of the interface | `(payload) => void` | goes to this instance through `events` of the model; a call of an effect returns nothing |

The component is subscribed to its own instance only. Derived events and
other values of the interface are not there: read them from
`model.instance(id)`. See [In a component](./models#setup-component).

### useCollection {#usecollection}

```ts
function useCollection(collection, id, related?): CollectionView & RelatedValues;
function useCollection(union, ref): UnionView | undefined;
```

Everything about one instance in one hook.

| Argument | Description |
| --- | --- |
| `collection` | a collection |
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

For `related` of `useCollection`: the children of the instance, or a value
selected from them — a sum, a counter. Pass a stable `selector` (declared
outside the component) to avoid re-subscribing.

### useInstance {#useinstance}

```ts
function useInstance(source, id): State | undefined;
function useInstance(source, id, selector, isEqual?): Selected;
```

One instance, or a value selected from it. The component is subscribed to
its own instance only. `selector` receives `undefined` when the instance
does not exist; `isEqual` defaults to `Object.is`.

### useInstanceIds {#useinstanceids}

```ts
function useInstanceIds(source): string[];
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

function useCollection(collection, id: MaybeAccessor<Id>, related?): CollectionView & RelatedValues;
function useCollection(union, ref: MaybeAccessor<Ref>): () => UnionView | undefined;
function useInstance(source, id: MaybeAccessor<Id>, selector?, isEqual?): () => Selected;
function useModel(model, id: MaybeAccessor<Id>): () => ModelView<Api> | null;
```

| | React | Solid |
| --- | --- | --- |
| id, parent id, reference | a value | a value or a function that reads it |
| `useCollection(collection, id, related?)` | an object, new when something changed | one object; its properties are tracked when read, like `props` |
| `useCollection(union, ref)` and the other hooks | a value | an accessor |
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
function useCollection(collection, id: MaybeRefOrGetter<Id>, related?): CollectionView & RelatedValues;
function useCollection(union, ref: MaybeRefOrGetter<Ref>): ComputedRef<UnionView | undefined>;
function useInstance(source, id: MaybeRefOrGetter<Id>, selector?, isEqual?): ComputedRef<Selected>;
function useModel(model, id: MaybeRefOrGetter<Id>): ComputedRef<ModelView<Api> | null>;
```

| | React | Vue |
| --- | --- | --- |
| id, parent id, reference | a value | a value, a ref or a getter |
| `useCollection(collection, id, related?)` | an object, new when something changed | one plain object; its properties are tracked when read |
| `useCollection(union, ref)` and the other hooks | a value | a `ComputedRef` |
| actions | bound to the id of the render | read the id at the moment of the call |
| the set of keys in `related` | must be constant | fixed at the call |

A `ComputedRef` changes exactly when the React hook would rerender.

## Types

| Type | Description |
| --- | --- |
| `Collection<State, Payloads>` | the result of `collection` |
| `ModelSetup<Api>`, `Model<Api>` | a description of a model and a model run by key: see [model](#model) |
| `SetupContext` | what the function of a description gets: `{ id, deleted, $active }` |
| `SpawnApi<Api>` | the type of `spawn` of a model |
| `EffectConfig<Params>`, `SpawnConfig` | the second argument of `effect` and of `spawn.<name>` |
| `NamedModel<Api>` | the result of `model(create, options?)`: `Model<Api>` with `single` and `keyed` |
| `ModelView<Api>` | the result of [`useModel`](#usemodel), from `@effector-tools/models/react`, `/solid` and `/vue` |
| `SetupOptions`, `ModelOptions` | the options of `model(create, options)` and of `keyed(name, options)` |
| `Run<Api>` | an instance brought up for the time of an effect, as its handler sees it |
| `InstanceState<Api>` | the state of an instance: the values of the stores of its interface under the same names |
| `ModelEvents<Api>` | the type of `events` of a model |
| `ModelEmitted<Api>` | the type of `emitted` of a model |
| `ModelApi` | the constraint on an interface: an object of any units |
| `CollectionConfig<State, Payloads>` | the argument of `collection` |
| `CollectionLike<State>` | the part of a collection the relations need: a collection with any instance events fits |
| `CollectionState<State>` | `{ ids: string[]; instances: Record<string, State>; aliases: Record<string, string>; lastId?: number }`. `lastId` — the number of the last id given by `add` — appears with the first `add` |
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
| `CollectionView`, `UnionView`, `UnionInstance`, `ChildrenSpec` | the results of the hooks; exported from `/react`, `/solid` and `/vue` |
| `ModelSource<Api>` | what `useModel` needs of a model: `$instances` and `events` |
| `MaybeAccessor<T>` | `T \| (() => T)`: an argument of a Solid hook; from `/solid` |

`StateOf` gives the type of an instance without declaring it separately:

```ts
type Todo = StateOf<typeof Todos>;
```
