# How it works: concepts and decisions

This page is an explanation, not a reference. What problem the models solve,
which well-known ideas they are built from, what was given up and why —
including what lenses are, how they looked in the first version of the
library and what they became.

## The problem: a static graph and dynamic data

Effector describes a program as a graph of units: stores, events and effects
connected with `sample`. The graph is **static** — units are created once,
when a module is loaded. This is not an accident of the implementation but
the basis of the model: a static graph can be analysed, serialized by stable
identifiers (sid) and run in isolated scopes.

The data of an application is **dynamic**. A todo list, the rows of a form,
tabs, chats, the nodes of a tree: the same logic is needed as many times as
there are items right now, and its lifetime follows the data, not the code.

The collision of these two properties is the problem. It has three known
solutions.

| Approach | The idea | The price |
| --- | --- | --- |
| Units per instance | Every item gets its own set of stores and events | The graph grows with the data; units have to be destroyed; units created on the fly have no stable sids, so SSR and `fork` work with reservations |
| Families | A function "key → unit"; units are created lazily and cached: `atomFamily` in Recoil and Jotai | The same, hidden behind a cache; clearing the cache is up to the user |
| Normalized state | One store holds a dictionary "id → data"; the logic is functions over that dictionary | An instance stops being a "live object": it has no units of its own |

The first version of the library (`@effector-kit/models`, which this project
grew out of) took the first path: an instance was a small graph, and to make
a graph of instances live with scopes the runtime replaced Effector
internals. `@effector-tools/models` takes both the first and the third path,
each for its own job:

- a [model](./models#setup) — `model(() => { ... })` — is units per
  instance, built without replacing internals. It is the main form: an
  instance with its own effects, timers and requests is easiest to write
  as a small graph. The price from the table applies to it in full, so it
  fits tens and hundreds of instances; its [limits](./models#limits) are
  listed in the guide.
- a [collection](./collections) is normalized state: plain data per
  instance, with relations and lenses over it, for thousands of rows and
  for data that refers to other data.

Most of this page is about the collection, because that is where the
decisions are less obvious.

## Normalized state

The idea comes from relational databases: every entity is stored once and
addressed by a key, and everything else refers to it by that key instead of
holding a copy. In client applications it was popularized by Redux; Redux
Toolkit packages it as `createEntityAdapter` with a state of the form
`{ ids, entities }`.

The state of a collection has the same shape:

```ts
interface CollectionState<State> {
  ids: string[]; // the order
  instances: Record<string, State>; // the data by id
  aliases: Record<string, string>; // additional names
}
```

The list of `ids` is kept apart from the dictionary for a reason. The order
of keys in a JavaScript object is not the order of insertion: keys that look
like integers come first, in ascending order. For ids from a server (`'10'`,
`'2'`) this means that a dictionary alone does not keep the order.

A model has **one** writable store. `$instances`, `$ids` and `$aliases` are
derived from it. That decision is the consequence of a bug described below,
in the section on the order of writes.

## An instance is a value, not an object

In an object model an instance has an **identity**: it is "that very" object
even when all its fields have changed. In a normalized model the identity is
moved outside, into the key, and the instance itself is a **value**: an
immutable object that is replaced with a new one when it changes.

Three properties follow, and they are the point of the whole design.

- **A change is a function.** An instance event is described by a reducer
  `(state, payload) => state`. This is the architecture of Elm and Redux:
  state changes only through pure functions, which are easy to test and
  cannot be "half executed".
- **Comparison by reference is cheap and exact.** A reducer returns the same
  object when nothing changed, and untouched instances keep their references
  through any write (structural sharing). So a subscriber learns "my instance
  did not change" with one `===`.
- **The state is serializable as a whole.** It is plain data under one sid.
  `serialize`, `fork({ values })` and hydration work without special support.

The price is just as clear: an instance has no effects and no derived stores
of its own. Side effects are described outside — with an ordinary effect that
takes an id and writes the result with `update`. This is not a workaround but
the usual way in Effector: the logic of a model stays synchronous and pure,
asynchrony lives in effects.

## Commands and facts

A model has two kinds of events, and the difference between them matters.

- A **command** is a request: `create`, `update`, `delete`, `rename`. It may
  do nothing: delete an id that does not exist, rename to the same id.
- A **fact** is what happened: `deleted`, `renamed`, `applied`, `missed`. It
  fires only when the state really changed, and carries the outcome: real
  ids, the state before and after.

The distinction is borrowed from event-driven architectures (event sourcing,
CQRS), where a command expresses an intention and an event records what took
place. The practical meaning: react to facts. A subscription to the `delete`
command fires even when there was nothing to delete, and receives what the
caller passed — possibly an alias instead of the real id.

## Relations as integrity constraints

Since instances refer to each other by id, the classic question appears: what
happens to a reference when its target is deleted. Relational databases call
this referential integrity and solve it declaratively — with a rule on the
foreign key.

Relations in the library are the same rules.

| Relation | SQL counterpart | What happens to the dependent data |
| --- | --- | --- |
| `child` | `ON DELETE CASCADE` | children are deleted with the parent |
| `ref` to a single field | `ON DELETE SET NULL` | the reference becomes `null` |
| `ref` to a list | deleting rows of a link table | the id disappears from the list |
| both, on `rename` | `ON UPDATE CASCADE` | references are rewritten to the new id |

A relation does not change what an instance is: a reference remains an
ordinary field with a string. A relation only declares that the field is a
foreign key and takes over its maintenance. A tree comes naturally: a model
is a `child` of itself.

`union` is a **sum type** at the level of collections: several models
addressed by a pair `{ kind, id }`. The `kind` field works as the tag of a
discriminated union — TypeScript narrows the type of the state by it.

## The order of writes and glitches

The most instructive decision in the core came from a bug.

Reactive systems have a known problem, the **glitch**: a derived value is
momentarily computed from inconsistent inputs, because one source has already
updated and another has not. Effector avoids glitches this way: a `sample`
with a `source` runs once per tick, after all the stores have updated. For
derived data that is exactly right.

For **writes** it turns into lost data. The first version of the core handled
every command through a `sample`: read `$instances`, compute the new
dictionary, write it. When two commands arrived in one tick, the `sample` ran
once and remembered only the last call — the first write was gone. An
independent code review found the bug; the tests did not show it, because
`allSettled` runs every command in a tick of its own.

The conclusion turned out to be general: **protection from glitches and
sequential processing of commands are different requirements**, and one
mechanism does not cover both. Commands must not be coalesced. So every write
is a reducer of one store: a reducer reads the current state at the moment it
runs, and the commands of one tick are applied in order. Hence the single
writable store: two stores cannot be updated by one reducer.

Facts are derived from the updates of that store, not from the commands, for
the same reason.

## Causality between models

One store per model makes the writes inside it ordered, but a relation
between **two** models is a reaction of one store to a fact of another. It
runs after the commands already queued in the same tick.

An example: one `sample` clears the lists, creates them again with the same
ids and creates new cards for them. The fact "the list was deleted" reaches
the cards after the new cards have been created, and the cascade would delete
them — they refer to the same id.

This is a question of causality: a reaction must affect only what existed
**before** the event. Distributed systems solve it with logical clocks
(Lamport): events get monotonically growing stamps, and the order is
recovered from them instead of from the time of delivery.

The core does the same in miniature. Every write has a sequence number; a
model remembers when a field used by a relation was written, and a fact
carries the number of the write that produced it. A reaction skips instances
whose field was written after the fact. The precision is per field: if
another field of an instance was changed after its target was deleted, its
stale reference is still cleaned up.

A relation of a model with itself (a tree) is simpler: it is the same store,
so the reaction runs inside the same write, until a step produces no new
facts.

## Aliases: one more level of indirection

An alias is a second name of an instance. It is needed when an id changes
while something still holds the old one: an instance is created under a draft
id, the server returns the real one, but an open screen, the address of the
page or a request in flight know only the draft.

Aliases are kept in a separate dictionary and resolved at the entrance:
commands and hooks take an alias wherever they take an id. Two invariants
matter: an alias never equals an existing id and never points to a missing
instance. The first means that a real id always wins; the second, that
aliases are deleted together with the instance.

## Lenses

In the first version of the library lenses were the central notion. The
current one has them too, built differently. It is worth looking at what
they are and what changed.

### What a lens is

A lens is a pair of functions that describes **a part inside a whole**: how
to read the part, and how to get a new whole with the part changed.

```ts
interface Lens<Whole, Part> {
  get: (whole: Whole) => Part;
  set: (whole: Whole, part: Part) => Whole;
}
```

The main property of lenses is **composition**: a lens "todo → subtask" and a
lens "subtask → title" give a lens "todo → title of the subtask". Working
with nested immutable data becomes assembling a path instead of copying every
level by hand.

For a `get` / `set` pair to behave predictably it has to obey laws, stated in
the work on bidirectional transformations (Foster et al., 2007):

- you read what you wrote: `get(set(w, p)) = p`;
- writing what you read changes nothing: `set(w, get(w)) = w`;
- the second write overrides the first: `set(set(w, a), b) = set(w, b)`.

A lens is a special case of **optics**. The others differ in how many parts
they see.

| Optic | How many parts | Example |
| --- | --- | --- |
| Lens | exactly one | a field of an object |
| Prism | zero or one | a variant of a sum type: "if this is an adult passenger" |
| Traversal | any number | all items of a list; all that match a condition |

### Lenses in the first version of the library

There a lens described **a selection of instances and their parts**:

```ts
// the `completed` field of all todos
todoModel.lens.completed;

// all completed todos
todoModel.lens.where(todo => todo.completed);

// an action that differs by the variant of a union
passengers.lens.match({ adult: ..., child: ... });
```

In the terms of optics `lens.completed` is a traversal over all instances
with a lens of a field, `where` is a filtered traversal, `match` is a set of
prisms. The word "lens" was used broadly, as the name of the whole family.

A selection did nothing by itself. To connect it to the graph, a unit had to
be made from it:

```ts
sample({ clock: allToggled, target: todoModel.lens.completed.target() });
sample({ clock: completedCleared, target: completed.delete() });
```

The parentheses at the end are not a whim of the API. A lens is a
description, while `sample` takes units; one description gives different
units (an event to write, an event of a change, an event to delete), and
which one is needed had to be said with a call. And every call created units
— so lenses ran into the static graph again.

### Lenses now

In a normalized model most of these roles are played by simpler things, and
a lens is needed less often.

| Role | Optic | In the current package |
| --- | --- | --- |
| Address one instance | a lens by key | an id |
| Read a part of an instance | `get` | a selector in `useInstance(model, id, selector)` |
| Change a part of an instance | `set` / `over` | `update({ id, data })`, an instance event |
| A variant of a union | a prism | `kind` in a reference `{ kind, id }` |
| The children of an instance | a traversal along a relation | `child.$idsByParent` |
| Select by a condition | a filtered traversal | `lens(Model).where(...)` |
| A field of the selected | a traversal composed with a lens | `lens(Model).field(key)` |

The last two rows are [`lens`](./lenses): a description of a selection that
is narrowed step by step. What changed compared with the first version is how
a description becomes units.

```ts
const completed = lens(Todos).where(todo => todo.completed);

sample({ clock: completedCleared, target: completed.delete });
sample({ clock: allToggled, target: lens(Todos).field('completed').set });
```

There are no calls at the end. The events and stores of a lens are its
properties, created once on first access. This became possible because of
how writes work now: an event of a lens is one more reducer of the model's
store, and the selection is computed inside it, from the state at the moment
of the write. In the first version a selection had to be turned into a
subgraph of units; here it stays a plain function that a reducer calls.

The same decision gives the laws for free. `field(key).set` followed by a
read of `$values` returns what was written, and setting the value that is
already there returns the same state object — the reducer sees that nothing
changed.

One restriction remains from the nature of the approach: a reducer cannot
read another store. A predicate that needs one takes it as a source, and
the write then reads it the way a `sample` with `source` does — the same
event called several times in one tick is applied once.

## Subscriptions in React

Normalized state goes badly with a naive subscription: if the component of a
list item reads the whole dictionary, any write rerenders every item.

The solution is standard — a **selector with an equality check**: a component
subscribes to a function of the state and rerenders only when its result has
changed. Immutability makes the check cheap: an instance that was not touched
is the same object.

Hence the shape of the hooks. A list renders ids and rerenders when their set
or order changes. An item gets an id and subscribes to its own instance. An
aggregate over the children (a total, a counter) is a selector over the
children: it rerenders only when the result changes, not on every child.

## What came out of it

The library is assembled almost entirely from known ideas; none of them is
new.

| Idea | Where it comes from | Where it is in the library |
| --- | --- | --- |
| Normalized state | relational databases, Redux | `$state`: `ids` + `instances` |
| Reducers | Elm, Redux | instance events |
| Commands and facts | event sourcing, CQRS | `delete` / `deleted`, `applied` |
| Referential integrity | SQL | `child`, `ref` |
| Sum type | algebraic data types | `union` |
| Logical clocks | distributed systems | the order between models |
| Optics | functional programming | `lens`, ids, selectors, `update` |
| Selectors with an equality check | Redux, Reselect | the hooks |

Its own contribution is in how they are combined with Effector: everything is
expressed with the public API (stores, events, reducers), the state of every
model is one store with a sid, and the library needs neither a plugin nor
access to internals. The form with units per instance has one exception:
it calls `withFactory`, the function the Effector plugin itself inserts for
factories and that is absent from the types.

## Where it does not fit

The chosen approach is not universal.

- **An instance cannot own a process.** A timer, a socket subscription, a
  state machine with asynchronous transitions per instance are described
  outside: the state of the process is in the instance, the process itself is
  in an effect that knows the id. If the logic of an instance is by nature a
  graph with effects, "units per instance" expresses it more naturally:
  this is the [model with an interface](./models#setup).
- **Every write goes through the one store of a model.** For thousands of
  instances this is unnoticeable; for hundreds of writes per second into a
  very large collection it is worth measuring.
- **Integrity between models is eventual within a tick**, not one
  transaction: the reaction of a relation runs as a separate step. Logical
  clocks cover the known cases except one, described in the
  [reference](./collections#relations): a list of references rewritten as a
  whole after its target was deleted.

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
