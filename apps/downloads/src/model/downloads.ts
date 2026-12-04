import { createEvent, sample, scopeBind } from 'effector';
import { model, task } from '@effector-tools/models';
import { downloadFx } from '../api';

export interface FileState {
  name: string;
  /** Bytes. */
  size: number;
  /** Bytes received so far. */
  loaded: number;
  /** How the last download ended; `idle` — it has not ended yet. */
  status: 'idle' | 'done' | 'cancelled' | 'failed';
}

export const Files = model({
  name: 'files',
  defaults: { name: '', size: 0, loaded: 0, status: 'idle' } as FileState,
});

export const downloadClicked = createEvent<string>();
export const cancelClicked = createEvent<string>();
export const removeClicked = createEvent<string>();
export const allStarted = createEvent();
export const allCancelled = createEvent();

const progressed = createEvent<{ id: string; loaded: number }>();

// A download is work over one file: every file has its own run, and several
// of them go at once. Loading can be thrown away at any moment, so a run is
// simply aborted — the signal stops the request itself.
export const download = task(Files, {
  effect: downloadFx,
  map: ({ id, state, signal }) => ({
    name: state.name,
    size: state.size,
    signal,
    // The request reports its progress from outside of effector: the callback
    // is bound to the scope of this run.
    onProgress: scopeBind((loaded: number) => progressed({ id, loaded }), {
      safe: true,
    }),
  }),
});

export const $activeCount = download.$pending.map(
  pending => Object.keys(pending).length,
);

// Which of the given files can be started: not busy and not downloaded yet.
const startable = (
  ids: readonly string[],
  files: Record<string, FileState>,
  pending: Record<string, true>,
): string[] =>
  ids.filter(
    id =>
      Object.hasOwn(files, id) &&
      !Object.hasOwn(pending, id) &&
      files[id]!.status !== 'done',
  );

const everyFileRequested = sample({ clock: allStarted, source: Files.$ids });

const started = sample({
  clock: [downloadClicked.map(id => [id]), everyFileRequested],
  source: { files: Files.$instances, pending: download.$pending },
  fn: ({ files, pending }, ids) => startable(ids, files, pending),
});

// A new attempt starts from zero.
sample({
  clock: started,
  filter: ids => ids.length > 0,
  fn: ids => ({ id: ids, data: { loaded: 0, status: 'idle' as const } }),
  target: Files.update,
});

// `start` takes a list: every file gets its own run.
sample({
  clock: started,
  fn: ids => ids.map(id => ({ id })),
  target: download.start,
});

sample({
  clock: progressed,
  fn: ({ id, loaded }) => ({ id, data: { loaded } }),
  target: Files.update,
});

sample({ clock: cancelClicked, target: download.abort });

sample({
  clock: allCancelled,
  source: download.$pending,
  fn: pending => Object.keys(pending),
  target: download.abort,
});

// A removed file needs no command of its own: deleting an instance stops its
// run and aborts the signal.
sample({ clock: removeClicked, target: Files.delete });

sample({
  clock: download.done,
  fn: ({ id }) => ({ id, data: { status: 'done' as const } }),
  target: Files.update,
});

sample({
  clock: download.failed,
  fn: ({ id }) => ({ id, data: { status: 'failed' as const } }),
  target: Files.update,
});

// What was received stays on the screen: the user sees where it stopped.
sample({
  clock: download.aborted,
  fn: ids => ({ id: ids, data: { status: 'cancelled' as const } }),
  target: Files.update,
});
