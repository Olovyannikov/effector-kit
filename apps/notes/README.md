# Notes on `@effector-tools/models`

- `Notes.instances.create` accepts a saved note or a null payload for a new
  draft. Drafts appear immediately and save in the background. The server id
  becomes a field, so the editor keeps its original selection.
- A refused pin rolls back independently of edits made during the request.
  The instance's `$signal` aborts a pending pin on deletion.
- `perform` assigns a draft id, selects the draft and creates the note together.
- Each confirmation uses the note id. A delivered answer closes the dialog
  and removes the original note only if the user confirmed.
- The model tests restore the selection, notes and draft counter in a new
  fork without repeating the save.

The same scenario on a collection, with `rename` and an alias, is a
recipe in the documentation.

```bash
pnpm --filter @examples/notes dev
pnpm --filter @examples/notes test
```
