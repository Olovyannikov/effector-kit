import { model } from '@effector-tools/models';
import {
  createEffect,
  createEvent,
  createStore,
  sample,
  scopeBind,
} from 'effector';
import { type Format, renderFx } from '../api';

// An export is a process, and here it is a model: what it does and what is
// seen of it while it runs is described in one place.
//
// The collection is not serialized — a process lives only while the
// application runs — so it needs no name.
export const Exports = model(
  ({ removed }) => {
    const progressed = createEvent<number>();
    const started = createEvent<AbortController>();

    const $format = createStore<Format | null>(null);
    const $progress = createStore(0).on(progressed, (_, done) => done);
    const $request = createStore<AbortController | null>(null, {
      serialize: 'ignore',
    }).on(started, (_, request) => request);

    const runFx = createEffect((format: Format) => {
      const request = new AbortController();

      started(request);

      return renderFx({
        format,
        signal: request.signal,
        // The server calls back from a timer, outside of effector.
        onProgress: scopeBind(progressed, { safe: true }),
      });
    });

    $format.on(runFx, (_, format) => format);

    // The export is removed from the list — the request stops.
    sample({
      clock: removed,
      source: $request,
      filter: Boolean,
      target: createEffect((request: AbortController) => request.abort()),
    });

    return { format: $format, progress: $progress, runFx };
  },
  { serialize: 'ignore' },
);
