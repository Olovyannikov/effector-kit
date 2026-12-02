# Changelog

## 1.0.0-alpha.2

### Added

- **Aliases**: `aliases(model)` — one instance reachable by several ids:
  `$aliases`, `add`, `remove`, and `resolved(event)` to write through an
  alias. Aliases follow `delete`, `clear` and `rename` of the instances.
  `resolveAlias(aliases, id)` is exported for use in `sample`.
- **React**: `useResolvedId(aliases, id)` — the real id for an id that may
  be an alias.

## 1.0.0-alpha.1

### Added

- **Relations** between models. A reference is an ordinary field with an id;
  a relation keeps such fields consistent.
  - `child({ parent, model, key })` — children are deleted together with the
    parent and follow its `rename`; `$idsByParent` index.
  - Trees: a model can be a `child` of itself with a nullable key. Deleting a
    node deletes its whole branch.
  - `ref({ from, field, to })` — a field with one id or a list. Deleted
    targets disappear from references, renamed ones are renamed.
  - `union({ ... })` — several models as one collection addressed by
    `{ kind, id }`, with `create`, `upsert` and `delete` routed to the model
    of the kind. `ref` accepts a union as a target.
- **React hooks**: `useChildIds`, `useChildren` (the children of one parent
  or an aggregate over them) and `useUnionInstance`.

### Changed

- `exports` provide separate type declarations for ESM and CJS consumers.
- `engines.node` is declared: `>=18`.
- Peer ranges are bounded: `effector >=23.4.4 <24`,
  `effector-react >=23.3.0 <24`.

## 1.0.0-alpha.0

Initial release: `model` with immutable instances and synchronous reducers,
`create` / `upsert` / `update` / `delete` / `rename` / `clear`, the `missed`
event, and the React hooks `useInstance`, `useInstanceIds`,
`useInstanceEvents`.
