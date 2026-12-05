# Notes on `@effector-tools/models`

Optimistic creation: a note appears at once and is saved in the background.
A pin shows at once too and goes back if the server refuses.

What it shows:

- `model(() => { ... })` — a note is a model with an interface
  (`src/model/note.ts`): typing, saving and pinning are inside one function
- a stable key — the note keeps the id it was created with; the id given by
  the server is a field, so the selection is never rewritten
- separate stores — a refused pin goes back, and the text typed meanwhile is
  not touched
- `removed` from the context — a note deleted while its request is on the
  way aborts it by itself
- reading a store from outside the model — the switch "the server refuses"
- `Keyed.effect` — deleting asks first (`src/model/confirm.ts`): the question
  is an instance that lives while the effect waits for the answer
- `$instances` in tests — the state of a note as the screen sees it

The same scenario on a collection of data, with `rename` and an alias, is a
recipe in the documentation.

```bash
pnpm --filter @examples/notes dev
pnpm --filter @examples/notes test
```
