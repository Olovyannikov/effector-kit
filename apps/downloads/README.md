# Downloads on `@effector-tools/models`

Files are downloaded independently, each with its progress. A download can be
cancelled, and a file can be removed while it is on the way.

What it shows:

- `model(() => { ... })` — a file is a model with an interface: the state, the
  request and the rules are inside one function (`src/model/file.ts`), and
  outside there are only `start`, `cancel` and what the screen reads
- `keyed` — every file is an instance with its own units: several downloads
  go at once, and a row is subscribed to its own file only
- `removed` from the context — a file removed on the way aborts its request
  by itself
- the Effector plugin in `vite.config.ts` — the stores inside the description
  get sids, and the state of every file is serialized
- `api` with a list — "Download all" and "Cancel all"
- `$instances` — the counter of active downloads is a value over the states
  of all the instances

The same application was first written with `task` over a collection of
data. The comparison is in the pull request that introduced this form.

Loading is safe to abort: nothing changes on the server. For a request that
does change something — see how the [food](../food) example closes an order
for changes instead.

```bash
pnpm --filter @examples/downloads dev
pnpm --filter @examples/downloads test
```
