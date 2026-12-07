import { createEffect } from 'effector';

export interface SaveParams {
  draftId: string;
  /** The switch in the toolbar: the stand-in for the server answers with an error. */
  fail: boolean;
}

export interface SaveResult {
  draftId: string;
  /** The id assigned by the server. */
  id: string;
}

// A stand-in for the server: it answers in a second and a half with its own id.
export const saveNoteFx = createEffect<SaveParams, SaveResult>(
  async ({ draftId, fail }) => {
    await new Promise(resolve => setTimeout(resolve, 1500));

    if (fail) {
      throw new Error('The server is not available');
    }

    return { draftId, id: `note-${crypto.randomUUID().slice(0, 6)}` };
  },
);

export interface PinRequest {
  id: string;
  pinned: boolean;
  signal: AbortSignal;
  /** The switch in the toolbar: the stand-in for the server answers with an error. */
  fail: boolean;
}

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
