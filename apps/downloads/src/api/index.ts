import { createEffect } from 'effector';

export interface DownloadParams {
  name: string;
  /** Bytes. */
  size: number;
  /** Aborted when the download is cancelled: the work really stops. */
  signal: AbortSignal;
  /** Called with the number of bytes received so far. */
  onProgress: (loaded: number) => void;
}

const CHUNK = 320_000;
const INTERVAL = 160;

// A stand-in for `fetch(url, { signal })` that reads the body in chunks: it
// reports the progress and rejects as soon as the signal is aborted.
export const downloadFx = createEffect(
  ({ size, signal, onProgress }: DownloadParams) =>
    new Promise<void>((resolve, reject) => {
      let loaded = 0;

      const aborted = () => {
        clearInterval(timer);
        reject(new Error('The download was aborted'));
      };
      const timer = setInterval(() => {
        loaded = Math.min(size, loaded + CHUNK);
        onProgress(loaded);

        if (loaded === size) {
          clearInterval(timer);
          signal.removeEventListener('abort', aborted);
          resolve();
        }
      }, INTERVAL);

      if (signal.aborted) {
        aborted();
      } else {
        signal.addEventListener('abort', aborted, { once: true });
      }
    }),
);
