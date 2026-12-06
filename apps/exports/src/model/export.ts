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
  ({ deleted }) => {
    const progressed = createEvent<number>();

    const $format = createStore<Format | null>(null);
    const $progress = createStore(0).on(progressed, (_, done) => done);
    const $request = createStore<AbortController | null>(null, {
      serialize: 'ignore',
    });

    const renderWithRequestFx = createEffect(
      ({ format, request }: { format: Format; request: AbortController }) =>
        renderFx({
          format,
          signal: request.signal,
          // The server calls back from a timer, outside of effector.
          onProgress: scopeBind(progressed, { safe: true }),
        }),
    );
    // An effect calls an effect: the controller is made here, and the inner call
    // carries it to the store.
    const runFx = createEffect((format: Format) =>
      renderWithRequestFx({ format, request: new AbortController() }),
    );
    const abortFx = createEffect((request: AbortController) => request.abort());

    $format.on(runFx, (_, format) => format);
    $request.on(renderWithRequestFx, (_, { request }) => request);

    // The export goes away — deleted from the list, or done — and its request
    // stops; aborting a request that is over does nothing.
    sample({
      clock: deleted,
      source: $request,
      filter: Boolean,
      target: abortFx,
    });

    return { format: $format, progress: $progress, runFx };
  },
  { serialize: 'ignore' },
);
