import { model, type Context } from '@effector-tools/models';
import { attach, createEvent, createStore, scopeBind } from 'effector';
import { type Format, renderFx } from '../api';

// Every export gets an independent signal and progress callback.
export const Exports = model(
  ({ created, $signal }: Context<Format>) => {
    const progressed = createEvent<number>();
    const $format = createStore<Format | null>(null).on(
      created,
      (_, format) => format,
    );
    const $progress = createStore(0).on(progressed, (_, done) => done);
    const runFx = attach({
      source: $signal,
      effect: (signal, format: Format) =>
        renderFx({
          format,
          signal,
          onProgress: scopeBind(progressed, { safe: true }),
        }),
    });
    return { format: $format, progress: $progress, runFx };
  },
  { serialize: 'ignore' },
);
