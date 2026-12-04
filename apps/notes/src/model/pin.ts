import { task, type TaskContext } from '@effector-tools/models';
import {
  attach,
  createEffect,
  createEvent,
  createStore,
  sample,
} from 'effector';
import { Notes } from './notes';

interface PinRequest {
  id: string;
  pinned: boolean;
  signal: AbortSignal;
  /** The switch in the toolbar: the stand-in for the server answers with an error. */
  fail: boolean;
}

export const pinToggled = createEvent<string>();
export const serverFailsToggled = createEvent<boolean>();

/** A switch for the demo: with it on, the server rejects the next requests. */
export const $serverFails = createStore(false).on(
  serverFailsToggled,
  (_, fails) => fails,
);

// A stand-in for the server: it thinks for a second and may refuse.
export const requestPinFx = createEffect(
  async ({ signal, fail }: PinRequest): Promise<void> => {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 1000);

      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new Error('The request was aborted'));
      });
    });

    if (fail) {
      throw new Error('The server is not available');
    }
  },
);

const pinNoteFx = attach({
  source: $serverFails,
  mapParams: (request: Omit<PinRequest, 'fail'>, fail) => ({
    ...request,
    fail,
  }),
  effect: requestPinFx,
});

// An optimistic write: the pin shows at once, the server is asked afterwards.
// If it refuses, only the pin goes back — whatever was typed meanwhile stays.
export const pinning = task(Notes, {
  effect: pinNoteFx,
  map: ({ id, params, signal }: TaskContext<unknown, boolean>) => ({
    id,
    pinned: params,
    signal,
  }),
  optimistic: (note, pinned: boolean) => ({ ...note, pinned }),
});

sample({
  clock: pinToggled,
  source: { notes: Notes.$instances, aliases: Notes.$aliases },
  filter: ({ notes, aliases }, id) => Object.hasOwn(notes, aliases[id] ?? id),
  fn: ({ notes, aliases }, id) => ({
    id,
    params: !notes[aliases[id] ?? id]!.pinned,
  }),
  target: pinning.start,
});

/** The note whose pin the server refused — to tell the user why it went back. */
export const $pinFailedId = createStore<string | null>(null)
  .on(pinning.failed, (_, { id }) => id)
  .reset(pinning.done, pinToggled);
