import { spawn } from '@effector-tools/models';
import { createEvent, createStore, sample } from 'effector';
import { type ExportedFile, type Format, isCancelled } from '../api';
import { Exports } from './export';
import { notifyFx } from './toast';

export const exportRequested = createEvent<Format>();
export const exportCancelled = createEvent<string>();

export const exportFx = spawn(Exports.runFx);

/** A ready file with a key of its own: the list is keyed by it, not by position. */
export interface ReadyFile extends ExportedFile {
  key: number;
}

export const $files = createStore<ReadyFile[]>([]).on(
  exportFx.doneData,
  (files, file) => [{ ...file, key: (files[0]?.key ?? 0) + 1 }, ...files],
);

sample({ clock: exportRequested, target: exportFx });

// Cancelling is removing the instance: it stops its request by itself.
sample({ clock: exportCancelled, target: Exports.instances.delete });

sample({
  clock: exportFx.doneData,
  fn: file => `${file.name} is ready`,
  target: notifyFx,
});

// A cancel is not a failure: the user did it, and the message says so.
sample({
  clock: exportFx.fail,
  fn: ({ params, error }) =>
    isCancelled(error)
      ? `The ${params.toUpperCase()} export was cancelled`
      : `The ${params.toUpperCase()} export failed`,
  target: notifyFx,
});
