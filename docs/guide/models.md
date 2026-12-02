# Models and contracts

## Contract

A contract describes the data of one instance.

```ts
import {
  contract,
  define,
  type TNumber,
  type TString,
} from '@effector-kit/models';

const makeCounterContract = contract({
  label: define.store(define.schema<TString>(), ''),
  count: define.store(define.schema<TNumber>(), 0),
  reset: define.event(define.schema<TNumber>()),
});

const counterContract = makeCounterContract();
```

- `define.store(schema, defaultValue)` — a writable store
- `define.event(schema)` — an event
- `contract(shape)` returns a factory; call it to get the contract

Types are described with schema helpers: `TString`, `TNumber`, `TBoolean`,
`TVoid`, `TArray`, `TObject`, `TRecord`, `TUnion`, `TIntersect`, `TEnum`.

::: warning Reserved name
`id` is reserved for the instance id. It cannot be a contract field or a
top-level key returned from `fn`.
:::

### Generic contracts

Use `TRef<'Name'>` as a type parameter and pass the real type to the factory:

```ts
const makeValueContract = contract({
  value: define.store(define.schema<TRef<'Value'>>(), '' as never),
  change: define.event(define.schema<TRef<'Value'>>()),
});

const stringValueContract = makeValueContract<{ Value: string }>();
```

## Model

```ts
import { createEvent, sample } from 'effector';
import { model } from '@effector-kit/models';

const counterModel = model({
  contract: counterContract,
  fn: ({ label, count, reset }) => {
    const incremented = createEvent();

    sample({
      clock: incremented,
      source: count,
      fn: value => value + 1,
      target: count,
    });

    sample({ clock: reset, target: count });

    return { label, count, incremented, reset };
  },
});
```

`fn` runs **once**. Whatever it returns becomes the API of the model:
stores, events, effects, nested plain objects, [child models and
refs](./composition).

### Local and derived stores

Stores created inside `fn` belong to the instance too:

```ts
fn: ({ count }) => {
  const $opened = createStore(false);
  const $isEmpty = count.map(value => value === 0);

  return { count, panel: { $opened }, $isEmpty };
},
```

### External units

A model can read and call units declared outside of it:

```ts
const $filter = createStore<'all' | 'active'>('all');

const todoModel = model({
  contract: todoContract,
  fn: ({ completed }) => {
    const $visible = combine(completed, $filter, (isCompleted, filter) =>
      filter === 'all' ? true : !isCompleted,
    );

    return { completed, $visible };
  },
});
```

A `sample` whose `clock` is an external unit runs for **every** instance.

## Instances

```ts
counterModel.create({ id: 'a', data: { label: 'A', count: 1 } });
counterModel.create([
  { id: 'b', data: { label: 'B', count: 2 } },
  { id: 'c', data: { label: 'C', count: 3 } },
]);

counterModel.delete('a');
counterModel.delete(['b', 'c']);
```

| Unit                | Description                              |
| ------------------- | ---------------------------------------- |
| `model.create`      | create one or several instances          |
| `model.delete`      | delete by id, alias or a list of them    |
| `model.$instances`  | `Record<id, data>` of alive instances    |
| `model.$aliases`    | `Record<aliasId, instanceId>`            |
| `model.lens`        | the root [lens](./lenses)                |
| `model.static(data)`| plain units shaped like the model API    |

### `$instances`

Instance objects are mutable: their identity is what the runtime uses as the
instance context. When a store of any instance changes, `$instances` gets a
**new collection reference** with the same instance objects inside, so
derived stores stay up to date:

```ts
const $completedCount = todoModel.$instances.map(
  todos => Object.values(todos).filter(todo => todo.completed).length,
);
```

Do not rely on the identity of an instance object to detect changes.

## Aliases {#aliases}

An alias lets one instance be addressed by several ids — for example, a
temporary client id and the id assigned by the server.

```ts
chatModel.create({ id: 'server-id', data: { title: 'Chat' } });
chatModel.addAlias({ aliasId: 'draft-id', instanceId: 'server-id' });

// Targets the original instance.
chatModel.lens.ids('draft-id').title.target();

chatModel.removeAlias('draft-id');
```

Rules:

- deleting an instance removes all its aliases
- deleting by alias deletes the original instance
- creating an instance with an id equal to an alias removes that alias
- a real instance id always wins over an alias with the same value

## `model.static(data)`

Plain Effector units with the shape of the model API, not attached to any
instance. Useful for a single always-alive copy:

```ts
const api = counterModel.static({ label: 'Total', count: 10 });

api.count.getState(); // 10
```
