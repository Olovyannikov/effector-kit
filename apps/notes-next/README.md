# Notes on `@olovyannikov/effector-models`

Optimistic creation: a note appears at once under a draft id and is saved in
the background. When the server answers with its own id, the instance moves
to it, and the draft id stays as an alias.

What it shows:

- `rename` — the instance moves to the server id in one step, together with
  everything typed while saving
- `alias` — the draft id keeps working: the selection is never rewritten
- `useModel` — reads and writes by the id as it is, real or alias, and
  returns the real one
- `useResolvedId` — the real id behind the selection, to highlight the row
- `renamed` and `deleted` — facts to react to instead of commands

```bash
pnpm --filter @effector-kit/notes-next-app dev
pnpm --filter @effector-kit/notes-next-app test
```
