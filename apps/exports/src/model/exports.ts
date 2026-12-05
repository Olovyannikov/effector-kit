import { createEffect, createEvent, createStore, sample } from 'effector';
import type { ExportedFile, Format } from '../api';
import { Exports } from './export';
import { notifyFx } from './toast';

export const exportRequested = createEvent<Format>();
export const exportCancelled = createEvent<string>();

// An ordinary effect. Every call brings up its own export: while the call is
// on the way the export is in `Exports.$instances`, and when it ends the
// instance is gone by itself.
export const exportFx = createEffect((format: Format) =>
  Exports.spawn.runFx(format),
);

export const $files = createStore<ExportedFile[]>([]).on(
  exportFx.doneData,
  (files, file) => [file, ...files],
);

sample({ clock: exportRequested, target: exportFx });

// Cancelling is removing the instance: it stops its request by itself.
sample({ clock: exportCancelled, target: Exports.remove });

sample({
  clock: exportFx.doneData,
  fn: file => `${file.name} is ready`,
  target: notifyFx,
});

sample({
  clock: exportFx.fail,
  fn: ({ params }) => `The ${params.toUpperCase()} export was cancelled`,
  target: notifyFx,
});
