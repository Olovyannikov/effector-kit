import { createEffect, createEvent, createStore, sample } from 'effector';
import { Notes } from './notes';

export const noteAdded = createEvent();
export const noteSelected = createEvent<string>();
export const selectedDeleted = createEvent();

// The id the note was opened with — think of a route parameter. It is never
// rewritten: after saving, the draft id keeps working as an alias.
export const $selectedId = createStore<string | null>(null);
const $lastDraft = createStore(0);

interface SaveParams {
  draftId: string;
}

interface SaveResult {
  draftId: string;
  /** The id assigned by the server. */
  id: string;
}

// A stand-in for the server: it answers in a second and a half with its own id.
export const saveNoteFx = createEffect<SaveParams, SaveResult>(
  async ({ draftId }) => {
    await new Promise(resolve => setTimeout(resolve, 1500));

    return { draftId, id: `note-${crypto.randomUUID().slice(0, 6)}` };
  },
);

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

// Optimistic creation: the note appears at once, under a temporary id.
sample({
  clock: draftRequested,
  fn: id => ({ id, data: { title: 'New note' } }),
  target: Notes.create,
});

sample({ clock: draftRequested, target: $selectedId });

sample({
  clock: draftRequested,
  fn: draftId => ({ draftId }),
  target: saveNoteFx,
});

// The server answered: the instance moves to the server id in one step.
// Whatever was typed while saving moves with it.
sample({
  clock: saveNoteFx.doneData,
  fn: ({ draftId, id }) => ({ from: draftId, to: id }),
  target: Notes.rename,
});

// `renamed` is a fact: it fires only if the note was really moved — not when
// the draft was deleted before the answer came. The old id becomes an alias,
// so everything that still holds it keeps reading and writing the same note.
sample({
  clock: Notes.renamed,
  fn: ({ from, to }) => ({ alias: from, id: to }),
  target: Notes.alias,
});

sample({
  clock: Notes.renamed,
  fn: ({ to }) => ({ id: to, data: { saved: true } }),
  target: Notes.update,
});

// `delete` accepts the alias as well as the real id.
sample({
  clock: selectedDeleted,
  source: $selectedId,
  filter: (id): id is string => id !== null,
  target: Notes.delete,
});

// `deleted` lists real ids and their aliases: every id that stopped working.
sample({
  clock: Notes.deleted,
  source: $selectedId,
  filter: (selectedId, ids) => selectedId !== null && ids.includes(selectedId),
  fn: () => null,
  target: $selectedId,
});
