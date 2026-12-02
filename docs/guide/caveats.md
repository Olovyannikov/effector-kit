# Status and caveats

`effector-kit` is experimental. This page lists what you should know before
relying on it.

## Stability

- The API may change in any minor version before 1.0.
- The runtime routes computations to instances by patching **Effector
  internals**. It is tested against `effector` 23.x; a new Effector release
  can break it. Pin exact versions of `effector` and of the kit.
- `@effector-kit/models` must be installed **once**: two copies in a bundle
  mean two runtime contexts. `@effector-kit/react` declares it as a peer
  dependency for that reason.

## Semantics

- `fn` of a model runs once. Do not create units conditionally or per
  instance inside it.
- `lens.*.target()`, `.clock()` and `.delete()` declare units: call them at
  module level or inside `fn`.
- Instance objects are mutable and keep their identity. `$instances` gets a
  new collection reference on every change — compare the collection, not the
  instances.
- `id` is a reserved name in contracts and model APIs.

## Not supported yet

- **Recursive models**: a model cannot be a `child` of itself. Trees are
  available in [keyed models](./keyed-models#child).
- **Fine-grained subscriptions**: `useModel` subscribes to the whole graph of
  a model, so a change in one instance rerenders every component that uses
  the model. Returned entities and handlers are referentially stable, which
  keeps `memo` effective.
- **Serialization helpers** for instances across server and client.

## Packages

`@effector-kit/forms` and `@effector-kit/inspector` exist in the repository
as placeholders and are not published.
