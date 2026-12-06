---
layout: home

hero:
  name: effector-tools
  text: Dynamic models for Effector
  tagline: Describe a piece of logic once. Create and delete as many independent instances as your data needs.
  actions:
    - theme: brand
      text: Get started
      link: /guide/models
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
  - title: Models
    details: Stores, events, effects and sample that belong together, described once by a function. Every instance gets its own units and lives under an id.
    link: /guide/models#setup
  - title: Processes and transactions
    details: An effect can own an instance for the time it runs — temporary state, nested transactions, a rollback — and stays an ordinary effect for the rest of the app.
    link: /guide/models#setup-effect
  - title: Only the public Effector API
    details: An instance is ordinary units, bound with useUnit, tested with fork and allSettled, serialized with sids.
  - title: Collections for plain data
    details: Thousands of rows or a normalized answer of a backend — values without units per instance, with child, ref, union, lenses and aliases.
    link: /guide/collections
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
