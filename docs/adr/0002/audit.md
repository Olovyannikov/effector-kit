# Model API audit

[Decision](../0002-one-model-interface.md) · [Examples](./examples.md) · [Plan](./plan.md)

The baseline is Models 0.13.0 and Forms 0.4.2. The target below describes a breaking change. The last section records the migration decisions.

## Public surface

The built 0.13 package exports 12 runtime values at the root and 11 from each UI adapter. The target has seven root functions plus `KeyTakenError` and one hook per adapter. These counts exclude types, the legacy entry and the separate Forms package. Moving operations under `instances` improves discoverability but does not reduce their number.

| Keep | Reason |
| --- | --- |
| `model`, `spawn`, `KeyTakenError` | One way to address instances. Only a functional model owns the local effect required by `spawn`. |
| `child`, `ref` | Ownership cascades deletes. A reference only drops the link. Both follow renames and use `field`. |
| `union` | Booking routes a `{ kind, id }` reference to independent models with different commands, even when ids coincide. |
| `normalize` | Food reloads nested menus. Tree Todo loads arbitrary depth. Keep `set`, `upsert`, parent context and recursive specs. Allow a direct relation under `nested` and infer the id from a string `item.id` when available. |
| `computed` | Tree Todo reads descendant results through `get`. Preserve cycle detection and reuse unchanged results. Use `combine` or store `.map` for simple projections. |
| `useModel` | Bind commands to a scope and select one instance. A union reference narrows the available fields and commands by kind. |

## Operations by owner

| Owner | Target |
| --- | --- |
| Both forms | User commands at the top level. Under `instances`, expose `$ids`, `$state`, `$items`, `$count`, `at`, `create`, `addFx`, `delete`, `reset`, `created` and `deleted`. |
| Functional model | Keep local events, effects, nested models, activation and the existing failure and restoration events. Add a local `reset` event to the context. |
| Object model | Add commands with `.api`. Put `update`, `upsert`, `set`, `move`, `rename`, `renamed`, `clear`, `seed`, `restore`, `filter` and `sortBy` under `instances`. |
| Selection | Chain `filter` and `sortBy`. Read the same four stores. `update` and `delete` act on the matching ids at write time. Keep stable order for equal sort keys. |
| Binding from `instances.at(id)` | Expose bound commands directly. Under `instance` keep `$id`, `$state`, lifecycle events and addressed `create`, `reset`, `delete`. Object bindings also have `update`, `upsert` and `rename`. |
| UI for an existing instance | Expose values and bound commands, plus `instance.id`, `reset` and `delete` under `instance`. Object views also have `instance.update` and `instance.rename`. Missing instances yield `null`. |

`$state` maps ids to states. Read `$ids` for identity and order. The proposed `$items` shape is an ordered array of states without injected ids. This keeps domain fields like `id` intact. Use `$ids` for keyed rendering. Keep `$count` as a convenience for existing selection consumers. Build optional projections lazily.

## Write semantics

| Operation | Missing id | Existing active id |
| --- | --- | --- |
| `create` | Initialize | Skip |
| `update` | Skip | Patch |
| `upsert` | Initialize | Patch |
| `set` | Initialize | Replace from initial values and incoming fields |

`set` reconciles the whole ordered list and removes omitted ids. Preserve the reference of each unchanged state. Each address uses `{ id, payload }`. Object creation accepts an optional partial state. Functional creation follows `Context<T>`. Preserve the existing activation path for a saved functional instance.

- `addFx` generates ids per scope, accepts one envelope or a batch, and returns `string[]` in input order. Allow omission only when creation needs no payload. Keep array payloads inside their envelope. Share id generation across extensions.
- Publish the whole successful batch before emitting `created({ id, payload, state })` once per new instance. Capture initialized state before observers can change another instance. Keep the local `created` payload unchanged. Emit `deleted({ id, state })` for each removed active instance and `renamed({ from, to })` on a move to a new id.
- `reset(id)`, `reset(ids)` and `reset()` target one, many or all instances. Object state returns to the declared initial values. A functional model decides which local units react. `clear` removes instances. A missing selection must never turn a bound reset into a reset of all instances.
- `seed` supplies initial values to a fork. `restore` silently reinstates a saved object model snapshot. Functional hydration keeps its existing `activate` and `restored` semantics.

## What disappears and what replaces it

| 0.13 surface | Migration |
| --- | --- |
| `collection({ name, defaults, events })`, `.events.x`, `data` | `model(initial, reducers, options)`, `.x`, `payload`. Keep the old explicit name when needed for persistence. Replace intentional overwrites through `create` explicitly. |
| `add`, `autoCreate`, `missed`, `applied` | Use `addFx` or explicit `upsert`. Keep first-write creation and per-write facts private to Forms. A store update cannot identify the command that caused it. |
| `alias`, `unalias`, `$aliases`, `resolveAlias` | Rename an object instance and update any external selected id. An old id stops resolving. Use a stable local id for a process. |
| `lens`, `where`, `only`, `field`, `first`, `last` | Use selections and patches or functional updates. Read the ends of `$ids` for display. A read followed by a write can observe a different selection, so test existing write paths before removal. |
| `useCollection`, `useInstance`, `useUnionInstance`, `useResolvedId` | Use `useModel` for a model or union. Migrate fine-grained selectors separately, especially in Forms. |
| `useInstanceIds`, `useChildIds`, `useReferrerIds`, `useComputed`, `useChildren`, `childrenOf` | Read stores with platform tools. Preserve stable per-parent and per-target results and move shared aggregations to the model. |
| `collectionState` | Use `seed` for initial values and `$snapshot` for round trips. Retire this helper with the old collection API. |

Do not add a public model `.on`, a second configuration syntax, `.map` or `.mapById`. External events already compose with `sample` and `prepend`. Plain store projections cover mapping. A model with fields called `state` and `reducers` must remain valid data.

## Evidence from the current implementation

- **Storage.** A local Node 24 experiment added 1,000 todos after warming up 50, then measured retained heap after garbage collection. Median growth across three runs was about 214 KiB for a collection, 203 KiB for one model holding a dictionary and 46 MiB for one functional instance per todo. These are workload-specific measurements. The dictionary still needed explicit routing for missing and repeated ids.
- **Writes.** With two toggles in one tick, a batched `sample` delivered one update. With batching disabled, two patches derived from the same source could still read the same old value. Applying the reducer inside the write preserved both changes. Keep this property when replacing lens writes.
- **Rendering.** In a React probe, editing a child's value and then adding a child to another parent produced two unnecessary renders with a plain selector on today's index. Reusing the unchanged id array in the index matched the existing hook, with only the initial render and one render when the observed parent gained a child. Check interleaved scopes before depending on cached arrays.

## Forms

Forms needs the state immediately after each action. Two submits separated by an edit in one tick must report different values. The [Forms store](../../../packages/effector-forms/lib/model/storage.ts) keeps that information private and serializes only the table under the existing sid. Forms and its adapters have no Models dependency. Consumers can read `form.$state` or keep reading `form.model.$instances` during migration. Low-level collection commands that bypass form validation are no longer available.

## Migration decisions

1. **Snapshot round trip.** Object models expose `instances.$snapshot` with ids in order, instance data and the generated id counter. A silent restore keeps the higher counter so undo cannot reissue generated ids. The dictionary in `$state` alone cannot preserve order or the counter.
2. **Conflicts.** A rename onto an occupied id leaves both instances and their children intact. A generator that repeats a taken id fails the call with `KeyTakenError` without publishing a partial batch.
3. **Reset and links.** Reset all fields to initial values, including links. Restore consistent snapshots of related models together. Verify the resulting indexes, including references in both directions.
4. **Names and types.** Reject duplicate commands and collisions with exposed state or infrastructure at compile time and runtime. Reserve `kind` only for union participants and `api` only for object models. Keep existing functional reserved names.
5. **Compatibility.** Keep old exports during development. Migrate Forms, apps and documentation first, then retire superseded exports in one breaking release. Document migration of aliases, snapshots and public types.
