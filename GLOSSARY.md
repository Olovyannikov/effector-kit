# effector-tools

Libraries for building effector applications out of models: units created
dynamically, grouped by meaning, with collections of plain data as an add-on
for normalized data.

## Language

### Models

**Model**:
A description of effector units that belong together by meaning, from which
**Instances** are created at run time.
_Avoid_: keyed model, setup model, factory

**Instance**:
What lives under one id: in a **Model** a set of units, in a **Collection** a
plain value.
_Avoid_: item, entry, record, copy

**Interface**:
The local units and nested **Models** returned by the description of an
**Instance**.
_Avoid_: API object, shape

**Command**:
An attempt to invoke a callable event or effect on selected **Instances**.
A derived event reports what occurred inside an **Instance**.

**Activation**:
Restoring saved **Instances** in a scope, explicitly or on an addressed command.

**Collection**:
An add-on for plain data: many **Instances** of one shape kept as values, with
reducers, relations and lenses over them, without units per instance.
_Avoid_: data model, store of models, keyed store

### Food example

**Order**:
What the user is going to buy in one restaurant: one per restaurant, from the
first visit until it is placed.
_Avoid_: cart, basket

**Order line**:
One dish of an **Order** with the additives chosen for it.
_Avoid_: dish order, item

**Draft**:
The additives being chosen on the page of a dish before it goes into the
**Order**.
_Avoid_: draft additives, selection

**Placement**:
The transaction that turns an **Order** into a placed one: every dish is
reserved, then paid for, then confirmed, and a failed step undoes the ones
before it.
_Avoid_: submission, checkout

**Payment**:
The part of a **Placement** that takes the money, a transaction of its own
with its own undo.
_Avoid_: charge
