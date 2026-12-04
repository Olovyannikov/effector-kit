import { createEvent, createStore, sample } from 'effector';
import { Note } from './note';

export const Notes = Note.keyed('notes');

export const notesLoaded =
  createEvent<{ id: string; title: string; text: string }[]>();
export const noteAdded = createEvent();
export const noteSelected = createEvent<string>();
export const selectedDeleted = createEvent();

export const $selectedId = createStore<string | null>(null);
const $lastDraft = createStore(0);

sample({
  clock: notesLoaded,
  fn: notes => notes.map(note => note.id),
  target: Notes.add,
});

sample({
  clock: notesLoaded,
  fn: notes =>
    notes.map(({ id, title, text }) => ({ key: id, params: { title, text } })),
  target: Notes.api.loaded,
});

sample({ clock: noteSelected, target: $selectedId });

const draftRequested = sample({
  clock: noteAdded,
  source: $lastDraft,
  fn: last => `draft-${last + 1}`,
});

sample({
  clock: draftRequested,
  source: $lastDraft,
  fn: last => last + 1,
  target: $lastDraft,
});

// Optimistic creation: the note appears at once and saves itself.
sample({ clock: draftRequested, target: [Notes.add, $selectedId] });

sample({
  clock: draftRequested,
  fn: key => ({ key }),
  target: Notes.api.created,
});

sample({
  clock: selectedDeleted,
  source: $selectedId,
  filter: (id): id is string => id !== null,
  target: Notes.remove,
});

// `removed` is a fact: the keys that really left the collection.
sample({
  clock: Notes.removed,
  source: $selectedId,
  filter: (selectedId, keys) =>
    selectedId !== null && keys.includes(selectedId),
  fn: () => null,
  target: $selectedId,
});
