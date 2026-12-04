import { createEvent, createStore, sample } from 'effector';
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
  target: Files.add,
});

sample({
  clock: filesLoaded,
  fn: files =>
    files.map(({ id, name, size }) => ({ key: id, params: { name, size } })),
  target: Files.api.described,
});

// A file decides by itself whether it can be started or cancelled.
sample({
  clock: allStarted,
  source: Files.$keys,
  fn: keys => keys.map(key => ({ key })),
  target: Files.api.start,
});

sample({
  clock: allCancelled,
  source: Files.$keys,
  fn: keys => keys.map(key => ({ key })),
  target: Files.api.cancel,
});

// A removed file learns about it and aborts its request by itself.
sample({ clock: removeClicked, target: Files.remove });

// Which files are being downloaded: collected from the facts of the instances.
const $active = createStore<string[]>([])
  .on(Files.any.started, (keys, { key }) => [...keys, key])
  .on(Files.any.stopped, (keys, { key }) => keys.filter(id => id !== key));

export const $activeCount = $active.map(keys => keys.length);
