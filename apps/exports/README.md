# Exports on `@effector-tools/models`

Several exports run side by side, each with its progress, and report when
they are ready. An export can be cancelled, and a notification dismissed.

- `spawn(Exports.runFx)` creates one instance for each running export.
- `Exports.instances.$state` holds the progress shown in the list.
- `Exports.instances.delete` cancels an export. The request uses the instance's abort signal.
- `spawn(Toasts, handler)` shows a notification until a timer expires or `instance.once('dismissed')` resolves. Temporary instances stay out of snapshots.

```bash
pnpm --filter @examples/exports dev
pnpm --filter @examples/exports test
```
