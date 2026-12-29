# effector-tools

Libraries for building Effector applications from models of data and processes.

## Language

### Models

**Model**

A description shared by **Instances** of the same kind. An **Object model**
describes plain data and a **Functional model** describes a process.
_Avoid_: keyed model, setup model, factory

**Object model**

A **Model** whose **Instances** are values with the same fields and initial
state. Its **Commands** describe changes to those values.

**Functional model**

A **Model** whose **Instances** each own their Effector units and may own
nested **Models**.

**Instance**

The state and behaviour associated with one id in a **Model** for one
lifetime.
_Avoid_: item, entry, record, copy

**Interface**

The fields, **Commands**, events and nested **Models** exposed to a caller.
Different interfaces can address the same **Instances**.
_Avoid_: API object, shape

**Command**

An attempt to perform an operation on selected **Instances**. A derived
event can report what occurred inside an **Instance**.

**Output**

A read-only event exposed by a **Functional model**. It reports an emission
from an active **Instance**.

**Binding**

An interface for an address, selected by a string or a store. A **Binding**
follows the address across lifetimes. A callback from `useModel` follows a
single **Instance** across renames and expires when that lifetime ends.

**Activation**

Restoring saved **Instances** in a scope, explicitly or on an addressed command.

**Collection**

An ordered set of plain values addressed by id. Each value represents
one **Instance** of an **Object model**.
_Avoid_: data model, store of models, keyed store

**Selection**

An ordered subset of **Instances** that follows its source and current
criteria. Changes to selected **Instances** affect the original **Model**.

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
