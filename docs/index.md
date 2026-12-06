---
layout: home

hero:
  name: effector-tools
  text: Dynamic models for Effector
  tagline: Describe a piece of logic once. Create and delete as many independent instances as your data needs.
  actions:
    - theme: brand
      text: Get started
      link: /guide/keyed-models
    - theme: alt
      text: Tutorial
      link: /guide/keyed-tutorial
    - theme: alt
      text: Forms
      link: /guide/forms
    - theme: alt
      text: Examples
      link: /guide/examples

features:
  - title: Plain data, pure reducers
    details: An instance is an immutable object, an instance event is a reducer. Nothing new to learn for the logic itself.
  - title: Only the public Effector API
    details: Stores, events and sample. One store with a sid per model, so fork, serialize and hydration work as with any other store.
  - title: Relations
    details: child for owned collections and trees, ref for fields with ids, union to treat several models as one. Integrity is kept for you.
    link: /guide/keyed-models#relations
  - title: Aliases
    details: One instance reachable by several ids — a draft id next to the server id. Everything that takes an id takes an alias.
    link: /guide/keyed-models#aliases
  - title: One hook in React
    details: useCollection gives the state, the events and what is needed from the children. Every component subscribes to its own instance.
    link: /guide/keyed-models#react
  - title: Scope first
    details: Works with fork, allSettled and Provider, so models are tested without a UI.
  - title: Forms
    details: A form library on the same core. Fields, synchronous validation with functions or Standard Schema, lists of rows, per-field subscriptions.
    link: /guide/forms
  - title: Ready for AI agents
    details: An agent skill and llms-full.txt teach coding agents the rules of the library.
    link: /guide/agents
  - title: Live examples
    details: Every example runs right in the documentation.
    link: /guide/examples
---
