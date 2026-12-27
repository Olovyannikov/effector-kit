# How the models work

A dish in a menu has a price and a name. An order has pending requests and cleanup. [Food](./examples#food-order) uses one object model for the menu and a functional model to isolate each order. Both have an id and live in an Effector scope.

For a walkthrough of the choices behind this design, see [Why use models?](./why-models)

## Storage and lifetime

An object model stores values by id and keeps their order separately. `$items` follows that order without injecting an id into domain data. An extension adds commands and reuses the same storage. A thousand dishes share the writer. A binding is allocated only when requested.

Each functional instance owns units created by its description. Activation restores the graph from saved data. Deletion disposes of the instance and its children. Effects can use the local abort signal to stop external work. A result from an old lifetime must never update a new instance with the same id.

## Commands and outcomes

A command describes intent. When two callers create the same id, only the first creates an instance. A command observer can see both attempts. An observer of `instances.created` sees one result. A successful batch publishes before these events, so the first observer can read the entire batch.

## Ordering and relations {#causality-between-models}

Two toggles in one tick must cancel each other. Computing two replacement objects from an earlier store read risks overwriting one change. Object reducers run inside the write so each sees the latest value. A selection also resolves membership there. Use [selections](./lenses) for actions like clearing completed tasks.

An ownership link lives on the child as a parent id. The reverse index preserves the order of the child model. A parent rename rewrites the link. Deleting a parent cascades through descendants. A reference only clears the link when the target disappears. Use [transactions](./transactions) if the action also needs server confirmation.

## Subscriptions

Key lists by `$ids`, then bind individual instances with `useModel`. Updating one title preserves the references for unaffected tasks. `computed` can reuse shallowly equal results for unchanged branches. Keep other view state in the component when it has no meaning outside that view.

## Sources

- [Dynamic models](https://effector.dev/en/essentials/dynamic-models/) — the
  Effector documentation on the same problem.
- [`createEntityAdapter`](https://redux-toolkit.js.org/api/createEntityAdapter)
  — normalized state in Redux Toolkit.
- [The Elm Architecture](https://guide.elm-lang.org/architecture/) — state,
  messages and an update function.
- J. N. Foster, M. B. Greenwald, J. T. Moore, B. C. Pierce, A. Schmitt.
  _Combinators for Bidirectional Tree Transformations: A Linguistic Approach
  to the View-Update Problem._ ACM TOPLAS, 2007 — the laws of lenses.
- L. Lamport. _Time, Clocks, and the Ordering of Events in a Distributed
  System._ Communications of the ACM, 1978 — logical clocks.
- E. Bainomugisha et al. _A Survey on Reactive Programming._ ACM Computing
  Surveys, 2013 — a survey of reactive systems, glitches included.
- M. Fowler. [Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html),
  2005 — events as a record of what happened.
- [`movpushmov/effector-kit`](https://github.com/movpushmov/effector-kit) —
  the first version of the library, with lenses.
