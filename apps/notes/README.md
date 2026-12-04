# Notes on `@effector-tools/models`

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
- `task` with `optimistic` — pinning: the pin shows at once and goes back if
  the server refuses, while the text typed meanwhile stays

```bash
pnpm --filter @examples/notes dev
pnpm --filter @examples/notes test
```
