import { createEffect } from 'effector';

export type Format = 'pdf' | 'csv' | 'zip';

export interface RenderParams {
  format: Format;
  /** Aborted when the export is cancelled: the work really stops. */
  signal: AbortSignal;
  /** Called with the share of the work that is done, from 0 to 1. */
  onProgress: (done: number) => void;
}

export interface ExportedFile {
  name: string;
  /** Kilobytes. */
  size: number;
}

const files: Record<Format, ExportedFile & { steps: number }> = {
  csv: { name: 'report.csv', size: 84, steps: 6 },
  pdf: { name: 'report.pdf', size: 1_240, steps: 14 },
  zip: { name: 'archive.zip', size: 18_600, steps: 28 },
};

const INTERVAL = 180;

// A stand-in for a server that builds a file: it reports the progress and
// rejects as soon as the signal is aborted.
export const renderFx = createEffect(
  ({ format, signal, onProgress }: RenderParams) =>
    new Promise<ExportedFile>((resolve, reject) => {
      const { steps, ...file } = files[format];
      let step = 0;

      const aborted = () => {
        clearInterval(timer);
        reject(cancelled());
      };
      const timer = setInterval(() => {
        step += 1;
        onProgress(step / steps);

        if (step === steps) {
          clearInterval(timer);
          signal.removeEventListener('abort', aborted);
          resolve(file);
        }
      }, INTERVAL);

      if (signal.aborted) {
        aborted();
      } else {
        signal.addEventListener('abort', aborted, { once: true });
      }
    }),
);

/** An error of a request that was cancelled, not one that failed. */
export const cancelled = (): Error =>
  Object.assign(new Error('The export was cancelled'), { name: 'AbortError' });

export const isCancelled = (error: unknown): boolean =>
  error instanceof Error && error.name === 'AbortError';

/** Waits `ms`; a signal ends the wait early, and the timer is cleared. */
export const delayFx = createEffect(
  ({ ms, signal }: { ms: number; signal: AbortSignal }) =>
    new Promise<void>(resolve => {
      const timer = setTimeout(resolve, ms);

      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    }),
);
