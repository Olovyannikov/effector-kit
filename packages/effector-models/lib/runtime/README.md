# Model runtime

The function overload of `model` uses this runtime. The object overload uses the shared writer in `../model.ts`.
The previous model runtime is available from `@effector-tools/models/legacy`.

```ts
import { createEvent, createStore } from 'effector';
import { model, type Context } from '@effector-tools/models';

const Projects = model(() => {
  const Tasks = model(({ created }: Context<string>) => {
    const rename = createEvent<string>();
    const $title = createStore('')
      .on(created, (_, title) => title)
      .on(rename, (_, title) => title);

    return { title: $title, rename, renamed: rename.map(title => title) };
  });

  return { Tasks };
});

const project = Projects.instances.at('p');
const task = project.instance.models.Tasks.instances.at('t');
Projects.instances.create({ id: 'p' });
project.instance.models.Tasks.instances.create({ id: 't', payload: 'Draft' });
task.rename('Final');
```

The example runs in the global graph. In a fork, use `scopeBind`, `allSettled`
or `useModel` from the React, Solid or Vue adapter. Hooks can mount
before the first creation. React returns the row or `null`, Solid returns
an accessor and Vue returns a computed ref.

## Lifetime and ownership

- The first successful batch defines the interface. Reading an event earlier
  creates a stable handle. Commands represent attempts. A derived event such
  as `renamed` reports actual delivery.
- Use `task.outputs.renamed` for the derived event and
  `project.instance.models.Tasks` for the child interface. Both paths work
  before creation. Reading a path never starts the child.
  A saved UI command follows the instance through renames and unmounting.
  Deletion revokes the whole batch before the first abort listener runs.
  Address bindings can still target replacements.
- A model created inside a description belongs to that instance. Returning it
  makes it accessible through the parent's `at` binding. Deleting the parent
  also tears down private children. A captured child interface cannot open a
  root in another fork. Commands there are ignored and `addFx` and `spawn`
  reject with `AbortError`.
  This also applies to writes and snapshot restoration on a private object
  model. Its `seed` throws because a new fork cannot own the instance.
  Use `restore` in the owning scope. Every private writer in a deletion
  batch closes before the first abort listener runs. A foreign call to a
  live private model's `addFx` reports failure through Effector and releases
  its counters when idle. Direct calls to effects created by the description
  reject with `AbortError` in a foreign scope. After deletion, the cleared
  nodes reject direct calls before Effector increments the effect counter.
- Calling `Tasks.instances.at(id)` while describing a sibling creates a
  binding owned by that sibling instance. Calling it later on the child model
  itself ties the binding to the parent instance, both globally and in a fork.
  Late `filter` and `sortBy` selections follow the same ownership rule.
  Creating a new projection in a released region throws `Model region has
  been released` before it can subscribe to shared units.
  Bindings created through a root interface belong to the caller's region
  and can follow a replacement parent. Instance-owned bindings compute
  defaults in a temporary empty fork so keeping a store after disposal cannot
  pin a row that was present in the global graph at construction.
  Commands read the source id directly. The public id store has a separate
  subscription hook whose map may run after an unbatched command.
  Reading a binding store or sending a command through the binding
  subscribes that fork to the binding and its upstream dependencies.
  Siblings and downstream selections require their own subscription.
  Register map/combine chains from shared stores during preparation,
  before a reader can cache a selector. The selection can be created later
  or by another instance. Commands check the binding owner, the selector
  and its inputs before delivery. A shared id can outlive a binding, and
  a static filter has no input store to check. When another instance refines
  a selection with `filter` or `sortBy`, writes require both owners to be
  live. Private selections track the same owners without subscribing across
  forks. A binding that derives its id from the refinement also stops
  accepting commands and reporting deletions in later batches. Lazy stores
  created during abort inherit the same write restrictions as stores that
  existed when deletion began.
  Selections check their inputs before sampling to avoid repopulating a
  released store in the fork. Extensions, unions and normalizers use the
  same check on their command events before running reducers or mapping
  documents. The public event still reports the attempt. The destination
  model checks its own scope separately. Reactive selection commands read
  their inputs on the delivery stack. A persistent sample clock would keep
  the last update payload alive in the fork. Deletion events use the id
  captured at the start of the batch, even when the selector is released
  in that batch.
  A derived interface keeps all its upstream owners, including the owner
  of an extension that shares its storage with a module-level model.
  Projections that combine different scopes stay empty, even when a
  selector supplies a fallback id. Disposing a source
  invalidates cached reads in surviving projections and removes self-relation
  hooks. The remaining owner cannot revive those projections by writing.
  An unrelated instance that reads a selection first does not own its
  stores or public command events. On disposal, the delivery route stops
  accepting writes while subscriptions to public attempts remain active.
  Public projection stores live outside the source region, including
  stores declared inside the owner. Only the declaring instance can export
  them or their `updates` events directly. Reject cleared units during
  preparation even when their declaring instance matches. Build these
  stores with empty defaults. When an owner closes, publish the empty
  values together in each scope so a batched reader sees the cleared
  address and row together. Before sending the first reset, block reads
  of private inputs for every projection in the batch. Otherwise a reset
  can initialize a sibling selection with stale rows.
  If the description or preparation failed, discard values silently for
  the entire batch, including previously prepared instances and children.
  A local sample may still be connected to a shared writer at that point.
  Drop cached values from the fork registry and disconnect the public
  store from its private inputs. Cached command guards hold weak references
  to selector inputs and reject commands if an input is gone.
  A read after disposal caches only the
  empty default until the next scoped operation flushes that entry.
  This lets a mounted UI read an empty view on its next render. Keep the
  subscription to the shared row dictionary in the address owner's region.
  Resolve lazy dependencies in the caller so reading a selection's state
  first preserves its ids and items.
  Bound instance operations require the extension owner. Check the owner
  of each named command before reading its selector. Inherited commands
  keep their declaring owner, including through the UI adapters.
  Relation stores, including the lazy reference index, have their own
  projection. Reading them does not subscribe the reader to local cascade
  rules. Self-relations settle within the original write. Instance hooks
  are keyed by fork. Both deletion and rollback close writers, block
  selectors and disconnect external clocks across the affected batch
  before the first abort listener runs. Other rows keep their subscriptions.
  Local deletion handlers can still read the last projection, even if
  they are the first readers in the fork. Disposal releases its values
  after those handlers run. Cross-model links check their owner's scope
  and lifetime even if the description failed before subscription setup.
  A global read bypasses fork initialization. Refresh the binding from
  current global inputs on first use, without replaying missed events.
  Initializing an instance-owned projection does not subscribe the global
  graph. A root projection reads current global inputs at construction.
  Instance sample links stay local. Effector createWatch without a scope
  remains global.
  A saved spawn checks its own owner at the effect entry point, before
  Effector counts the call. The binding can have a different owner. Check
  its lifetime before reading selectors and again when the queued job
  starts. Disposal resets the current value
  of global binding stores and clears cached values in participating forks.
  A fork that only read seeded data exposes its registry on its first
  model write, so cleanup waits for that write.
- A root and its descendants share a queue per scope. The scope and lifetime
  token distinguish two instances that share an id. A batch publishes its
  ids, state and child views together. A failed description rolls back the
  batch. External work already started by a handler may need compensation.
- `spawn(Exports.runFx)` creates a temporary instance and invokes its local
  effect. The id is released before the outer effect settles. A request that
  ignores the abort signal can keep `allSettled` pending.
- Keep manual subscriptions and external resources tied to the deletion
  event or abort signal.
- Keep application reducers outside the model. Use `sample({ clock: tick })`
  to create an instance event before attaching a reducer to a shared store.
  Effector calls `off(tick)` during `on(tick, reducer)`. Repeating the same
  shared store and clock pair can remove an application reducer while the
  description is still running.
- Shared clocks keep positions in declaration order. Each fork maps a position
  to its own listener. Consecutive listeners in different forks can share a
  position without changing the order of unbatched samples. Dispatch still
  visits unused positions when one fork has many more listeners than another.
- In a fork, the region tracks subscriptions added by lazy projections as
  well as those created during setup. Deletion releases subscriptions before
  clearing the region, even if a clock was cleared earlier. Collecting an
  abandoned fork releases its positions through a finalizer. A saved command
  can keep the signal alive after the fork is collected. Check the weak fork
  reference at delivery for the binding and each selector input, including
  stores added by lazy projections. This check is independent of finalizer
  timing. Global owners have no fork to check.

## Serialization and restoration

A root uses its explicit name or the factory SID supplied by the Effector
plugin. Without either, persistence is disabled. A single SID stores the
ordered `ids` and `instances` for the tree. Each record contains `state` for
exported source stores, `private` for private stores with a SID, and optional
`children` keyed by public field or private model name. Derived stores are
recomputed. Before seeding, evict cached public projections along with
the region's stores. A downstream map can have read a default criterion
while the description was running.
Temporary instances and fields marked `serialize: 'ignore'` are
omitted.

Effector 23 treats some stores returned by `sample` as source stores. A
direct copy of an instance's abort signal is omitted from the snapshot.
An application that embeds signals inside objects or arrays must exclude
those stores from serialization or provide its own codec. Derive a live
value from serializable data and the new instance's `$signal` after
activation. Use a JSON round trip to check portable snapshots.

```ts
const client = fork({ values: JSON.parse(JSON.stringify(serialize(server))) });
await allSettled(Projects.instances.activate, { scope: client });
```

Read operations leave saved rows inactive. Activate before hydrating the UI,
or let an addressed command activate its saved root. Restoration runs from
children to parent and triggers `restored` in place of `created`. Inline
child activations share the parent's preparation. Check each saved id just
before activation because an earlier sibling can delete it. Check the
instance again before publishing because a later sibling can replace it.
The first failure closes the whole batch. A command that triggered the
failure skips delivery even to siblings that already started.
A failed root stays available for retry. Inspect `restoreFailed`
for its id, relative path and error. The 0.12 snapshot format is incompatible.

## Compatibility

`../effector/graph.ts` depends on Effector internals. It gates incoming edges by scope
and removes only state owned by the instance region. Recheck changes against
Effector 23.4.4, 23.5.0 and 23.5.2. Resolve both `effector` and
`effector/effector.mjs` to the same module when testing the UI adapters.
The package's Vitest configuration enables garbage collection for memory tests.
