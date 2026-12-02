---
layout: home

hero:
  name: effector-kit
  text: Dynamic models for Effector
  tagline: Describe a piece of logic once. Create and delete as many independent instances as your data needs.
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: Why dynamic models
      link: /guide/why
    - theme: alt
      text: Keyed models
      link: /guide/keyed-models
    - theme: alt
      text: Examples
      link: /examples

features:
  - title: Plain Effector inside
    details: A model is written with createEvent, createStore and sample. No new operators to learn for the logic itself.
  - title: Lenses instead of ids
    details: Select instances with where, ids, first or single and target, watch or delete them declaratively.
  - title: Composition
    details: child for owned collections, ref for tracked instances, union to treat several models as one.
  - title: React bindings
    details: useModel creates, keeps or selects instances. Stores come as values, events as onXxx handlers.
  - title: Scope first
    details: Works with fork, allSettled and Provider, so models are testable without a UI.
  - title: Next generation
    details: Keyed models — instances as plain immutable data, reducers instead of graphs, only the public Effector API. Trees, relations and aliases included.
    link: /guide/keyed-models
  - title: Live examples
    details: Every example runs right in the documentation, in both generations of the library.
    link: /examples
  - title: Experimental
    details: The API is still changing and the runtime relies on Effector internals. Pin exact versions.
---
