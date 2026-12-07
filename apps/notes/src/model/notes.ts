import { attach, createEvent, createStore, sample } from 'effector';
import { confirmFx } from './confirm';
import { Note } from './note';

export const Notes = Note.keyed('notes');

export const notesLoaded =
  createEvent<{ id: string; title: string; text: string }[]>();
export const noteAdded = createEvent();
export const noteSelected = createEvent<string>();
/** The start of the application: the notes from the server and the opened one. */
export const appStarted = createEvent<{
  notes: { id: string; title: string; text: string }[];
  selected: string | null;
}>();
export const selectedDeleted = createEvent();

export const $selectedId = createStore<string | null>(null);
// A model has no `createId`/`add` (a collection has): the draft ids come from a
// counter here.
const $lastDraft = createStore(0);

sample({
  clock: notesLoaded,
  fn: notes => notes.map(note => note.id),
  target: Notes.create,
});

sample({
  clock: notesLoaded,
  fn: notes =>
    notes.map(({ id, title, text }) => ({ id, payload: { title, text } })),
  target: Notes.events.loaded,
});

sample({ clock: appStarted, fn: ({ notes }) => notes, target: notesLoaded });
sample({
  clock: appStarted,
  fn: ({ selected }) => selected,
  target: $selectedId,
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
sample({ clock: draftRequested, target: [Notes.create, $selectedId] });

sample({
  clock: draftRequested,
  fn: id => ({ id }),
  target: Notes.events.created,
});

// Deleting asks first. The effect lives as long as the question is open; the
// note is removed only when the answer is "yes".
const deletionConfirmFx = attach({
  effect: confirmFx,
  mapParams: ({ title }: { id: string; title: string }) =>
    `Delete “${title || 'Untitled'}”?`,
});

// One question at a time: a second click on Delete does not open another.
sample({
  clock: selectedDeleted,
  source: {
    selectedId: $selectedId,
    notes: Notes.$instances,
    asking: deletionConfirmFx.pending,
  },
  filter: ({ selectedId, notes, asking }) =>
    !asking && selectedId !== null && Object.hasOwn(notes, selectedId),
  fn: ({ selectedId, notes }) => ({
    id: selectedId!,
    title: notes[selectedId!]!.title,
  }),
  target: deletionConfirmFx,
});

sample({
  clock: deletionConfirmFx.done,
  filter: ({ result }) => result,
  fn: ({ params }) => params.id,
  target: Notes.delete,
});

// `deleted` is a fact: the ids that really left the collection.
sample({
  clock: Notes.deleted,
  source: $selectedId,
  filter: (selectedId, keys) =>
    selectedId !== null && keys.includes(selectedId),
  fn: () => null,
  target: $selectedId,
});
