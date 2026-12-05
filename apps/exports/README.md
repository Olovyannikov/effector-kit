# Exports on `@effector-tools/models`

Several exports run side by side, each with its progress, and report when
they are ready. An export can be cancelled, and a notification dismissed.

What it shows:

- `spawn` — an export is a model (`src/model/export.ts`) whose instance
  lives exactly as long as an effect runs:
  `createEffect(format => Exports.spawn.runFx(format))`
- `$instances` — the list "In progress" is the exports that run now, each
  with its state
- `removed` from the context — "Cancel" removes the instance, and it stops
  its request by itself
- `effect` and `run.once` — a notification (`src/model/toast.ts`) is on the
  screen while its effect waits for the time to run out or for the button
- `model(fn, { serialize: 'ignore' })` — a process lives only while the
  application runs: the collections need neither a name nor a place in a
  snapshot
- units are destroyed when an instance is removed, so nothing accumulates
  however many exports were started

```bash
pnpm --filter @examples/exports dev
pnpm --filter @examples/exports test
```
