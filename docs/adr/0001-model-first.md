# Model first, collections as an add-on

The main idea of `@effector-tools/models` is the **Model**: effector units
created dynamically and grouped by meaning, so a process with its state, events
and effects is described in one place. A **Collection** of plain records is an
add-on for one specific job — normalized data from a backend, relations and
lenses over many records without units per record. Documentation, examples and
the skill start from the model; a collection is reached for when the data really
is plain records. Features of collections that duplicate what a model already
does are removed: `task` goes away, because a process over one record is an
effect inside a model, whose `pending` is visible per instance.

## Considered Options

- **Collections as sugar over models**: every record an instance with its own
  units. Rejected: units for each of thousands of records, sids for each, and
  relations, lenses and transactions rebuilt on top of them — what a collection
  exists for would be lost.
- **Both forms as equals** (the state before this decision): the reader has to
  pick between two answers to the same question, and features like `task` grow
  on the collection side to cover processes.
