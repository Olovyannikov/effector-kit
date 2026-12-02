# @olovyannikov/effector-models

Keyed models for [Effector](https://effector.dev): a collection of instances addressed by id, where every instance is plain immutable data and instance events are pure reducers.

Fork of [`@effector-kit/models`](https://github.com/movpushmov/effector-kit) by movpushmov, redesigned around one goal: **behave like ordinary Effector units**.

|                                                     | `@effector-kit/models` 0.4                                             | this package                                               |
| --------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------- |
| Write through instance event                        | async effect, lands after `sample` of the same tick                    | synchronous, visible in the same tick                      |
| Instance data                                       | mutated in place, `$instances` keeps its reference                     | immutable; untouched instances keep their reference        |
| `map` / `combine` / `useStoreMap` over `$instances` | miss writes                                                            | just work                                                  |
| Runtime                                             | global context, writes into `scope.reg`                                | public Effector API only                                   |
| `fork({ values })` / `serialize`                    | `$instances` read-only in types, instance stores `serialize: 'ignore'` | one `$instances` store with sid `effector-models:<name>`   |
| Contract defaults on `create`                       | not applied                                                            | applied                                                    |
| `create` over existing id                           | silently replaces                                                      | `create` replaces, `upsert` merges                         |
| Write to missing instance                           | silent `Promise.reject`                                                | ignored and reported via `missed`                          |
| React `useModel(lens)`                              | re-renders on any instance change, new object every render             | subscribed to its own instance, stable reference, selector |

Not carried over (yet): `ref`, `child`, `union`, aliases (use `rename`), `fn` with arbitrary graphs inside an instance — side effects stay outside, as usual in Effector.

## Install

```sh
pnpm add @olovyannikov/effector-models effector
# React bindings
pnpm add effector-react react
```

## Model

```ts
import { model } from '@olovyannikov/effector-models';

interface Document {
  documentId: string | null;
  pending: Patch | null;
  failed: boolean;
}

const defaults: Document = { documentId: null, pending: null, failed: false };

export const DocumentModel = model({
  name: 'document', // unique: sid of $instances is `effector-models:document`
  defaults,
  events: {
    patched: (doc, patch: Patch) => ({
      ...doc,
      pending: merge(doc.pending, patch),
      failed: false,
    }),
    sent: doc => ({ ...doc, pending: null }),
  },
});
```

A reducer returning the same object means "nothing changed": no store update, no re-render.

## API

| Unit            | Payload                                            | Behaviour                                                  |
| --------------- | -------------------------------------------------- | ---------------------------------------------------------- |
| `$instances`    | —                                                  | `Record<id, State>`, writable, has sid                     |
| `$ids`          | —                                                  | `string[]`                                                 |
| `create`        | `{ id, data? }` or array                           | creates with defaults; replaces existing id                |
| `upsert`        | `{ id, data? }` or array                           | merges into existing or creates with defaults              |
| `update`        | `{ id, data: Partial<State> \| (state) => State }` | existing only                                              |
| `delete`        | `id` or `id[]`                                     |                                                            |
| `rename`        | `{ from, to }`                                     | moves instance in one step (e.g. draft → created document) |
| `clear`         | —                                                  |                                                            |
| `events.<name>` | `{ id \| id[], payload }`                          | applies reducer synchronously                              |
| `missed`        | `{ action, ids }`                                  | writes addressed to instances that do not exist            |

```ts
sample({
  clock: saved,
  fn: patch => ({ id: documentId, payload: patch }),
  target: DocumentModel.events.patched,
});

// same tick: this sample already sees the patched instance
sample({
  clock: saved,
  source: DocumentModel.$instances,
  fn: instances => instances[documentId]?.pending,
  target: $pending,
});
```

Tests seed instances like any store: `fork({ values: [[DocumentModel.$instances, { a: { ... } }]] })`.

## React

```tsx
import {
  useInstance,
  useInstanceEvents,
  useInstanceIds,
} from '@olovyannikov/effector-models/react';

const Slide = ({ id }: { id: string }) => {
  const title = useInstance(SlideModel, id, slide => slide?.title);
  const { focused } = useInstanceEvents(SlideModel, id);
  // re-renders only when this slide's title changes
};

const Slides = () =>
  useInstanceIds(SlideModel).map(id => <Slide key={id} id={id} />);
```

- `useInstance(model, id)` — instance or `undefined`; `useInstance(model, id, selector, isEqual?)` — selected value. Pass a stable selector to avoid re-subscribing.
- `useInstanceIds(model)` — re-renders only when the set or order of ids changes.
- `useInstanceEvents(model, id)` — instance events bound to the id and to the scope from `Provider`.

## License

MIT. Original work © movpushmov.
