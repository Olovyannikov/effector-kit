import { createEvent, sample } from 'effector';
import { Files } from './file';

export const filesLoaded =
  createEvent<{ id: string; name: string; size: number }[]>();
export const removeClicked = createEvent<string>();
export const allStarted = createEvent();
export const allCancelled = createEvent();

sample({
  clock: filesLoaded,
  fn: files =>
    files.map(({ id, name, size }) => ({ id, payload: { name, size } })),
  target: Files.instances.create,
});

// A file decides by itself whether it can be started or cancelled.
sample({
  clock: allStarted,
  source: Files.instances.$ids,
  fn: ids => ({ id: ids }),
  target: Files.start,
});

sample({
  clock: allCancelled,
  source: Files.instances.$ids,
  fn: ids => ({ id: ids }),
  target: Files.cancel,
});

// A deleted file learns about it and aborts its request by itself.
sample({ clock: removeClicked, target: Files.instances.delete });

// A value over all the files: the states of the instances by id.
export const $activeCount = Files.instances.$state.map(
  files => Object.values(files).filter(file => file.loading).length,
);
