import { createEvent, createStore, perform, sample } from 'effector';
import { Confirmations } from './confirm';
import { Notes } from './note';

export const notesLoaded =
  createEvent<{ id: string; title: string; text: string }[]>();
export const noteSelected = createEvent<string>();
/** The start of the application: the notes from the server and the opened one. */
export const appStarted = createEvent<{
  notes: { id: string; title: string; text: string }[];
  selected: string | null;
}>();

export const $selectedId = createStore<string | null>(null, {
  sid: 'notes/selected',
});
// A model has no `createId`/`add` (a collection has): the draft ids come from a
// counter here.
const $lastDraft = createStore(0, { sid: 'notes/lastDraft' });

sample({
  clock: notesLoaded,
  fn: notes =>
    notes.map(({ id, title, text }) => ({ id, payload: { title, text } })),
  target: Notes.instances.create,
});

sample({ clock: appStarted, fn: ({ notes }) => notes, target: notesLoaded });
sample({
  clock: appStarted,
  fn: ({ selected }) => selected,
  target: $selectedId,
});
sample({ clock: noteSelected, target: $selectedId });

// Allocate the id, select the draft and create it in the same transaction.
export const noteAdded = perform({
  source: $lastDraft,
  target: {
    setCounter: $lastDraft,
    select: $selectedId,
    create: Notes.instances.create,
  },
  action: (target, last) => {
    const next = last + 1;
    const id = `draft-${next}`;
    target.setCounter(next);
    target.select(id);
    target.create({ id, payload: null });
  },
});

// Keep the original question open even if the selection changes.
export const selectedDeleted = perform({
  source: {
    selectedId: $selectedId,
    notes: Notes.instances.$state,
    dialogs: Confirmations.instances.$ids,
  },
  target: Confirmations.instances.create,
  action: (open, { selectedId, notes, dialogs }) => {
    if (dialogs.length || selectedId === null) return;
    const note = notes[selectedId];
    if (!note || !Object.hasOwn(notes, selectedId)) return;
    open({ id: selectedId, payload: `Delete “${note.title || 'Untitled'}”?` });
  },
});

// Closing a note must preserve a selection made while the question was open.
sample({
  clock: Notes.instances.deleted,
  source: $selectedId,
  filter: (selectedId, { id }) => selectedId === id,
  fn: () => null,
  target: $selectedId,
});
