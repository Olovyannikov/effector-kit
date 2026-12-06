import { createEvent, sample } from 'effector';
import { File } from './file';

// Every file is an instance of the same model, with its own request.
export const Files = File.keyed('files');

export const filesLoaded =
  createEvent<{ id: string; name: string; size: number }[]>();
export const removeClicked = createEvent<string>();
export const allStarted = createEvent();
export const allCancelled = createEvent();

sample({
  clock: filesLoaded,
  fn: files => files.map(file => file.id),
  target: Files.create,
});

sample({
  clock: filesLoaded,
  fn: files =>
    files.map(({ id, name, size }) => ({ id, payload: { name, size } })),
  target: Files.events.described,
});

// A file decides by itself whether it can be started or cancelled.
sample({
  clock: allStarted,
  source: Files.$ids,
  fn: ids => ({ id: ids }),
  target: Files.events.start,
});

sample({
  clock: allCancelled,
  source: Files.$ids,
  fn: ids => ({ id: ids }),
  target: Files.events.cancel,
});

// A deleted file learns about it and aborts its request by itself.
sample({ clock: removeClicked, target: Files.delete });

// A value over all the files: the states of the instances by id.
export const $activeCount = Files.$instances.map(
  files => Object.values(files).filter(file => file.loading).length,
);
