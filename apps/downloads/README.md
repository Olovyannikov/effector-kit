# Downloads on `@effector-tools/models`

Files are downloaded independently, each with its progress. A download can be
cancelled, and a file can be removed while it is on the way.

What it shows:

- `model(() => { ... })` — a file is a model with an interface: the state, the
  request and the rules are inside one function (`src/model/file.ts`), and
  outside there are only `start`, `cancel` and what the screen reads
- `Files.instances.create` creates a batch with each file's name and size.
- `Files.start` and `Files.cancel` accept a list of ids. Each file controls its current request and aborts it on deletion.
- `Files.instances.$state` provides progress for the active downloads counter.
- `Files.instances.activate` restores saved progress without starting another request.

The same application was first written with `task` over a collection of
data. The comparison is in the pull request that introduced this form.

Loading is safe to abort: nothing changes on the server. For a request that
does change something — see how the [food](../food) example closes an order
for changes instead.

```bash
pnpm --filter @examples/downloads dev
pnpm --filter @examples/downloads test
```
