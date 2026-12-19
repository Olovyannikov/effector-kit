import { model, type Context } from '@effector-tools/models';
import { attach, createEvent, createStore, sample } from 'effector';
import { requestPinFx, saveNoteFx } from './api';

export const serverFailsToggled = createEvent<boolean>();

/** A switch for the demo: with it on, the server rejects the next requests. */
export const $serverFails = createStore(false).on(
  serverFailsToggled,
  (_, fails) => fails,
);

// One note with everything that happens to it: typing, saving in the
// background and pinning. The id of an instance is the id the note was
// created with, and it never changes: the id given by the server is a field.
type InitialNote = { title: string; text: string } | null;

function describeNote({ id, created, $signal }: Context<InitialNote>) {
  const titleChanged = createEvent<string>();
  const textChanged = createEvent<string>();
  /** A note that already lives on the server. */
  const loaded = created.filterMap(note => note ?? undefined);
  const pinToggled = createEvent();
  /** Tries the failed save again. */
  const saveRetried = createEvent();

  const $title = createStore('New note')
    .on(titleChanged, (_, title) => title)
    .on(loaded, (_, note) => note.title);
  const $text = createStore('')
    .on(textChanged, (_, text) => text)
    .on(loaded, (_, note) => note.text);
  /** The id the server knows the note by; `null` while it is being saved. */
  const $serverId = createStore<string | null>(null).on(loaded, () => id);

  // Saving does not touch the title and the text: whatever is typed while the
  // request is on the way stays where it is.
  const saveFx = attach({
    source: $serverFails,
    effect: saveNoteFx,
    mapParams: (_: void, fail) => ({ draftId: id, fail }),
  });
  const $saveFailed = createStore(false)
    .on(saveFx.fail, () => true)
    .reset(saveFx);

  sample({
    clock: created,
    filter: note => note === null,
    fn: () => undefined,
    target: saveFx,
  });
  // A failed save is not lost: the note offers to try again.
  sample({
    clock: saveRetried,
    source: { failed: $saveFailed, pending: saveFx.pending },
    filter: ({ failed, pending }) => failed && !pending,
    fn: () => undefined,
    target: saveFx,
  });
  $serverId.on(saveFx.doneData, (_, saved) => saved.id);

  // Pinning is optimistic: the pin shows at once, the server is asked
  // afterwards. If it refuses, the pin goes back.
  const $pinned = createStore(false);
  const $pinRefused = createStore(false);
  const pinFx = attach({
    source: { signal: $signal, fail: $serverFails },
    effect: requestPinFx,
    mapParams: (params: { id: string; pinned: boolean }, context) => ({
      ...params,
      ...context,
    }),
  });

  // One request at a time, and only after the server assigned an id.
  sample({
    clock: pinToggled,
    source: { pinned: $pinned, pending: pinFx.pending, serverId: $serverId },
    filter: ({ pending, serverId }) => !pending && serverId !== null,
    fn: ({ pinned, serverId }) => ({ id: serverId!, pinned: !pinned }),
    target: pinFx,
  });

  $pinned
    .on(pinFx, (_, { pinned }) => pinned)
    .on(pinFx.fail, (_, { params }) => !params.pinned);
  $pinRefused.on(pinFx.fail, () => true).reset(pinFx);

  return {
    title: $title,
    text: $text,
    serverId: $serverId,
    saved: $serverId.map(serverId => serverId !== null),
    saveFailed: $saveFailed,
    pinned: $pinned,
    pinning: pinFx.pending,
    pinRefused: $pinRefused,
    titleChanged,
    textChanged,
    pinToggled,
    saveRetried,
  };
}

export const Notes = model(describeNote, { name: 'notes' });
