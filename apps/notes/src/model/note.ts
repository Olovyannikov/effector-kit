import { model, type Context } from '@effector-tools/models';
import {
  attach,
  createEffect,
  createEvent,
  createStore,
  sample,
} from 'effector';
import { requestPinFx, saveNoteFx } from './api';

export const serverFailsToggled = createEvent<boolean>();

/** A switch for the demo: with it on, the server rejects the next requests. */
export const $serverFails = createStore(false).on(
  serverFailsToggled,
  (_, fails) => fails,
);

interface PinAttempt {
  pinned: boolean;
  request: AbortController;
}

// One note with everything that happens to it: typing, saving in the
// background and pinning. The id of an instance is the id the note was
// created with, and it never changes: the id given by the server is a field.
type InitialNote = { title: string; text: string } | null;

function describeNote({ id, created, deleted }: Context<InitialNote>) {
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
  const $pinRequest = createStore<AbortController | null>(null, {
    serialize: 'ignore',
  });
  const $pinRefused = createStore(false);

  // The server knows the note by its own id: pinning waits until it is saved.
  const pinFx = attach({
    source: { fail: $serverFails, serverId: $serverId },
    effect: ({ fail, serverId }, { pinned, request }: PinAttempt) =>
      requestPinFx({ id: serverId!, pinned, signal: request.signal, fail }),
  });
  // A controller of a request is a resource: it is made in an effect, not in a
  // `sample`, whose functions stay pure.
  const openPinFx = createEffect((pinned: boolean): PinAttempt => ({
    pinned,
    request: new AbortController(),
  }));
  const abortFx = createEffect((request: AbortController) => request.abort());

  sample({
    clock: pinToggled,
    source: { pinned: $pinned, request: $pinRequest, serverId: $serverId },
    filter: ({ request, serverId }) => request === null && serverId !== null,
    fn: ({ pinned }) => !pinned,
    target: openPinFx,
  });

  const pinStarted = openPinFx.doneData;

  sample({ clock: pinStarted, target: pinFx });

  // The answer of a request that was aborted is thrown away.
  const pinSettled = sample({
    clock: pinFx.finally,
    source: $pinRequest,
    filter: (request, { params }) => request === params.request,
    fn: (_, result) => result,
  });
  const pinRefused = pinSettled.filter({
    fn: ({ status }) => status === 'fail',
  });

  // A deleted note stops its request by itself. The request is read before the
  // store is cleared: clearing on `deleted` directly would leave nothing to abort.
  const pinAborted = sample({
    clock: deleted,
    source: $pinRequest,
    filter: Boolean,
  });

  sample({ clock: pinAborted, target: abortFx });

  $pinRequest
    .on(pinStarted, (_, { request }) => request)
    .reset(pinSettled, pinAborted);
  $pinned
    .on(pinStarted, (_, { pinned }) => pinned)
    // Only what this attempt wrote goes back.
    .on(pinRefused, (pinned, { params }) =>
      pinned === params.pinned ? !params.pinned : pinned,
    );
  $pinRefused.on(pinRefused, () => true).reset(pinStarted);

  return {
    title: $title,
    text: $text,
    serverId: $serverId,
    saved: $serverId.map(serverId => serverId !== null),
    saveFailed: $saveFailed,
    pinned: $pinned,
    pinning: $pinRequest.map(request => request !== null),
    pinRefused: $pinRefused,
    titleChanged,
    textChanged,
    pinToggled,
    saveRetried,
  };
}

export const Notes = model(describeNote, { name: 'notes' });
