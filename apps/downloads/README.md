# Downloads on `@effector-tools/models`

Files are downloaded independently, each with its progress. A download can be
cancelled, and a file can be removed while it is on the way.

What it shows:

- `task` — a download is work over one file: every file has its own run,
  several of them go at once
- `signal` — the request gets an `AbortSignal` and stops when the run is
  aborted: the progress freezes where it was
- `update` from the context of the task — the progress is written into the
  file while the work goes
- `abort` by a button, by "Cancel all" (a list of ids) and by deleting the
  instance
- `start` with a list — "Download all"
- `done`, `failed` and `aborted` — facts the status of a file is written
  from
- `useTaskPending` — whether this file is on the way

Loading is safe to abort: nothing changes on the server. For a request that
does change something — see how the [food](../food) example closes an order
for changes instead.

```bash
pnpm --filter @examples/downloads dev
pnpm --filter @examples/downloads test
```
