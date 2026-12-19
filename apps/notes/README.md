# Notes on `@effector-tools/models`

- `Notes.instances.create` accepts a saved note or a null payload for a new
  draft. Drafts appear immediately and save in the background. The server id
  becomes a field, so the editor keeps its original selection.
- A refused pin rolls back independently of edits made during the request.
  The local deletion event aborts a pending pin.
- `spawn(Confirmations.askFx)` opens a dialog. Its local effect waits for
  `answered` and stops waiting when the dialog is deleted.
- The model tests restore the selection, notes and draft counter in a new
  fork without repeating the save.

The same scenario on a collection, with `rename` and an alias, is a
recipe in the documentation.

```bash
pnpm --filter @examples/notes dev
pnpm --filter @examples/notes test
```
